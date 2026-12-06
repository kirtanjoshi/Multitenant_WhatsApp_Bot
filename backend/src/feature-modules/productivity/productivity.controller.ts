import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Public } from '../../utils/decorators/public.decorator';
import { ContextTokenService } from '../control-plane/context-token.service';
import { InternalServiceGuard } from '../control-plane/internal-service.guard';
import { IntegrationService } from '../integration/integration.service';
import { ApprovalService } from './approval.service';
import { CredentialLeaseService } from './credential-lease.service';
import { McpGatewayService } from './mcp-gateway.service';
import { PolicyService, ToolSchema } from './policy.service';
import { ScheduleService } from './schedule.service';

@Public()
@UseGuards(InternalServiceGuard)
@Controller('internal')
export class ProductivityController {
  constructor(
    private readonly contextTokens: ContextTokenService,
    private readonly integrations: IntegrationService,
    private readonly policy: PolicyService,
    private readonly leases: CredentialLeaseService,
    private readonly mcp: McpGatewayService,
    private readonly approvals: ApprovalService,
    private readonly schedules: ScheduleService,
  ) {}

  @Post('policy/validate')
  @HttpCode(HttpStatus.OK)
  async validatePolicy(
    @Headers('x-context-token') token: string | undefined,
    @Body()
    body: {
      integrationId?: string;
      namespacedTool?: string;
      args?: Record<string, unknown>;
      schema?: ToolSchema;
      executionToken?: string;
    },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.integrationId || !body?.namespacedTool) {
      throw new BadRequestException(
        'integrationId and namespacedTool are required',
      );
    }
    const integration = await this.integrations.findActiveForUser(
      body.integrationId,
      ctx.userId,
    );
    if (!integration) {
      throw new BadRequestException('Integration not found or disabled');
    }
    const rawName = body.namespacedTool.startsWith(`${body.integrationId}.`)
      ? body.namespacedTool.slice(body.integrationId.length + 1)
      : body.namespacedTool;
    const riskTier = this.policy.classifyRisk(rawName);
    const hasValidApproval =
      riskTier === 'write' && body.executionToken
        ? this.approvals.verifyExecutionToken(
            body.executionToken,
            ctx.userId,
            body.integrationId,
            body.namespacedTool,
            body.args ?? {},
          )
        : false;
    return this.policy.validateToolCall({
      integrationId: body.integrationId,
      allowedTools: integration.allowedTools ?? [],
      namespacedTool: body.namespacedTool,
      args: body.args ?? {},
      schema: body.schema,
      riskTier,
      hasValidApproval,
    });
  }

  @Post('credentials/lease')
  @HttpCode(HttpStatus.OK)
  issueLease(
    @Headers('x-context-token') token: string | undefined,
    @Body() body: { integrationId?: string; ttlSeconds?: number },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.integrationId) {
      throw new BadRequestException('integrationId required');
    }
    return this.leases.issueLease(
      ctx.userId,
      body.integrationId,
      body.ttlSeconds,
    );
  }

  @Post('mcp/discover')
  @HttpCode(HttpStatus.OK)
  discoverMcp(
    @Headers('x-context-token') token: string | undefined,
    @Body() body: { integrationId?: string },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.integrationId) {
      throw new BadRequestException('integrationId required');
    }
    return this.mcp.discoverTools(ctx.userId, body.integrationId);
  }

  @Post('mcp/call')
  @HttpCode(HttpStatus.OK)
  callMcp(
    @Headers('x-context-token') token: string | undefined,
    @Body()
    body: {
      integrationId?: string;
      namespacedTool?: string;
      args?: Record<string, unknown>;
      executionToken?: string;
    },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.integrationId || !body?.namespacedTool) {
      throw new BadRequestException(
        'integrationId and namespacedTool are required',
      );
    }
    return this.mcp.invokeTool({
      userId: ctx.userId,
      correlationId: ctx.correlationId,
      integrationId: body.integrationId,
      namespacedTool: body.namespacedTool,
      args: body.args ?? {},
      executionToken: body.executionToken,
    });
  }

  @Get('mcp/catalog')
  getMcpCatalog(@Headers('x-context-token') token: string | undefined) {
    const ctx = this.contextTokens.verify(token);
    return this.mcp.getAllowedCatalog(ctx.userId);
  }

  @Post('approvals')
  createApproval(
    @Headers('x-context-token') token: string | undefined,
    @Body()
    body: {
      integrationId?: string;
      action?: string;
      preview?: string;
      payload?: unknown;
    },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.integrationId || !body?.action || !body?.preview) {
      throw new BadRequestException(
        'integrationId, action, and preview are required',
      );
    }
    return this.approvals.create({
      userId: ctx.userId,
      correlationId: ctx.correlationId,
      integrationId: body.integrationId,
      action: body.action,
      preview: body.preview,
      payload: body.payload ?? {},
    });
  }

  @Post('approvals/consume')
  @HttpCode(HttpStatus.OK)
  consumeApproval(
    @Headers('x-context-token') token: string | undefined,
    @Body() body: { code?: string; payload?: unknown },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.code) throw new BadRequestException('code required');
    return this.approvals.consume({
      userId: ctx.userId,
      correlationId: ctx.correlationId,
      code: body.code,
      payload: body.payload ?? {},
    });
  }

  @Post('schedules')
  createSchedule(
    @Headers('x-context-token') token: string | undefined,
    @Body()
    body: {
      chatId?: string;
      integrationId?: string;
      action?: string;
      args?: Record<string, unknown>;
      intervalMinutes?: number;
      timezone?: string;
    },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (
      !body?.chatId ||
      !body?.integrationId ||
      !body?.action ||
      !body?.intervalMinutes
    ) {
      throw new BadRequestException(
        'chatId, integrationId, action, and intervalMinutes are required',
      );
    }
    return this.schedules.create({
      userId: ctx.userId,
      chatId: body.chatId,
      integrationId: body.integrationId,
      action: body.action,
      args: body.args,
      intervalMinutes: body.intervalMinutes,
      timezone: body.timezone,
    });
  }

  @Get('schedules/due')
  getDueSchedules() {
    const due = this.schedules.claimDue();
    return due.map((s) => {
      const correlationId = randomUUID();
      return {
        ...s,
        correlationId,
        contextToken: this.contextTokens.issue(s.userId, correlationId),
      };
    });
  }
}
