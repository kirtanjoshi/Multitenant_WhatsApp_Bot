import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Public } from '../../utils/decorators/public.decorator';
import { AuditService } from '../automation/audit/audit.service';
import { ContextTurn } from '../routing/conversation-context.entity';
import { ConversationContextService } from '../routing/conversation-context.service';
import { ContextTokenService } from './context-token.service';
import { GateInput, GateService } from './gate.service';
import { InternalServiceGuard } from './internal-service.guard';
import { UsageTrackerService } from './usage-tracker.service';

@Public()
@UseGuards(InternalServiceGuard)
@Controller('internal')
export class ControlPlaneController {
  constructor(
    private readonly gate: GateService,
    private readonly contextTokens: ContextTokenService,
    private readonly contextService: ConversationContextService,
    private readonly audit: AuditService,
    private readonly usage: UsageTrackerService,
  ) {}

  @Post('gate')
  @HttpCode(HttpStatus.OK)
  evaluateGate(@Body() body: GateInput) {
    return this.gate.evaluate(body);
  }

  @Post('reply/claim')
  @HttpCode(HttpStatus.OK)
  async claimReply(
    @Headers('x-context-token') token: string | undefined,
    @Body() body: { replyKey?: string },
  ) {
    this.contextTokens.verify(token);
    if (!body?.replyKey) throw new BadRequestException('replyKey required');
    const claimed = await this.gate.claimReply(body.replyKey);
    return { claimed };
  }

  @Get('context')
  async getContext(
    @Headers('x-context-token') token: string | undefined,
    @Query('conversationId') conversationId?: string,
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!conversationId) {
      throw new BadRequestException('conversationId required');
    }
    const found = await this.contextService.find(ctx.userId, conversationId);
    return found ?? { userId: ctx.userId, conversationId, recentTurns: [], selectedIntegrationId: null };
  }

  @Put('context')
  async putContext(
    @Headers('x-context-token') token: string | undefined,
    @Body()
    body: {
      conversationId?: string;
      turns?: ContextTurn[];
      selectedIntegrationId?: string | null;
    },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.conversationId) {
      throw new BadRequestException('conversationId required');
    }
    return this.contextService.update(ctx.userId, body.conversationId, {
      turns: body.turns,
      selectedIntegrationId: body.selectedIntegrationId,
    });
  }

  @Delete('context')
  @HttpCode(HttpStatus.OK)
  async resetContext(
    @Headers('x-context-token') token: string | undefined,
    @Query('conversationId') conversationId?: string,
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!conversationId) {
      throw new BadRequestException('conversationId required');
    }
    await this.contextService.reset(ctx.userId, conversationId);
    return { reset: true };
  }

  @Post('audit')
  @HttpCode(HttpStatus.OK)
  async recordAudit(
    @Headers('x-context-token') token: string | undefined,
    @Body()
    body: {
      action?: string;
      target?: string;
      decision?: 'allow' | 'deny';
      outcome?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    const ctx = this.contextTokens.verify(token);
    if (!body?.action || !body?.target || !body?.decision || !body?.outcome) {
      throw new BadRequestException(
        'action, target, decision, and outcome are required',
      );
    }
    await this.audit.record({
      userId: ctx.userId,
      actor: 'n8n_workflow',
      action: body.action,
      target: body.target,
      decision: body.decision,
      outcome: body.outcome,
      correlationId: ctx.correlationId,
      metadata: body.metadata,
    });
    return { recorded: true };
  }

  @Post('usage')
  @HttpCode(HttpStatus.OK)
  recordUsage(
    @Headers('x-context-token') token: string | undefined,
    @Body() body: { estimatedTokens?: number },
  ) {
    const ctx = this.contextTokens.verify(token);
    return this.usage.record(ctx.userId, body?.estimatedTokens ?? 0);
  }
}
