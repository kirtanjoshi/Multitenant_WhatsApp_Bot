import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { ResponseTransformInterceptorIgnore } from '../../../core/http/interceptors/response-transform.interceptor';
import { Public } from '../../../utils/decorators/public.decorator';
import { AntigravityBridgeService } from './antigravity-bridge.service';
import {
  HookDecisionResponse,
  PreInvocationHookPayload,
  PreToolUseHookPayload,
  StopHookPayload,
} from './antigravity.types';

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Localhost-only hook endpoints invoked by scripts/antigravity-hook.mjs. */
@Public()
@Controller('bridge/hooks')
export class AntigravityHooksController {
  constructor(private readonly bridge: AntigravityBridgeService) {}

  @Post('event')
  @HttpCode(HttpStatus.OK)
  @ResponseTransformInterceptorIgnore()
  async handleEvent(
    @Req() req: Request,
    @Body() body: PreInvocationHookPayload | StopHookPayload,
  ): Promise<Record<string, never>> {
    this.assertAuthorizedHook(req);
    return this.bridge.handleHookEvent(body ?? {});
  }

  @Post('approval-wait')
  @HttpCode(HttpStatus.OK)
  @ResponseTransformInterceptorIgnore()
  async handleApprovalWait(
    @Req() req: Request,
    @Body() body: PreToolUseHookPayload,
  ): Promise<HookDecisionResponse> {
    this.assertAuthorizedHook(req);
    return this.bridge.handlePreToolUseWait(body ?? {});
  }

  private assertAuthorizedHook(req: Request): void {
    const ip = req.ip ?? req.socket?.remoteAddress ?? '';
    const socketIp = req.socket?.remoteAddress;
    if (!LOOPBACK_IPS.has(ip) || (socketIp && !LOOPBACK_IPS.has(socketIp))) {
      throw new UnauthorizedException('Hook endpoint requires loopback access');
    }

    const expected = process.env.ANTIGRAVITY_HOOK_SECRET;
    if (!expected) {
      throw new UnauthorizedException('ANTIGRAVITY_HOOK_SECRET is not set');
    }

    const header = req.headers['x-bridge-hook-secret'];
    const provided = Array.isArray(header) ? header[0] : header;
    if (!provided) {
      throw new UnauthorizedException('Missing X-Bridge-Hook-Secret');
    }

    const expectedBuf = Buffer.from(expected, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (
      expectedBuf.length !== providedBuf.length ||
      !timingSafeEqual(expectedBuf, providedBuf)
    ) {
      throw new UnauthorizedException('Invalid X-Bridge-Hook-Secret');
    }
  }
}
