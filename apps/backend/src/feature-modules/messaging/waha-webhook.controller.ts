import {
  Controller,
  HttpCode,
  Inject,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { ResponseTransformInterceptorIgnore } from '../../core/http/interceptors/response-transform.interceptor';
import { Public } from '../../utils/decorators/public.decorator';
import { InboundPipeline } from './inbound-pipeline';
import { MESSAGING_ADAPTER, MessagingAdapter } from './messaging.types';

@Public()
@Controller('webhooks')
export class WahaWebhookController {
  constructor(
    @Inject(MESSAGING_ADAPTER) private readonly adapter: MessagingAdapter,
    private readonly pipeline: InboundPipeline,
  ) {}

  @Post('waha')
  @HttpCode(200)
  @ResponseTransformInterceptorIgnore()
  async receive(@Req() req: RawBodyRequest<Request>): Promise<{ ok: true }> {
    const rawBody = req.rawBody;
    if (!rawBody || !this.adapter.verifySignature(rawBody, req.headers)) {
      throw new UnauthorizedException();
    }

    for (const message of this.adapter.parseWebhook(rawBody, req.headers)) {
      await this.pipeline.process(message);
    }
    return { ok: true };
  }
}
