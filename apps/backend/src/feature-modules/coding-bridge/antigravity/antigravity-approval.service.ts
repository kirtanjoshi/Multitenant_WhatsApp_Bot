import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { Repository } from 'typeorm';
import { AuditService } from '../../automation/audit/audit.service';
import { OutboundMessageService } from '../../automation/outbound/outbound-message.service';
import { platformOf } from '../../routing/routing.types';
import { BridgeApproval } from '../entities/bridge-approval.entity';
import {
  APPROVAL_WAIT_TTL_MS,
  ApprovalResolutionResult,
  formatToolPreview,
  generateApprovalCode,
  ProjectWindowStatus,
  WaitingApproval,
} from './antigravity-bridge.helpers';
import { AntigravityIdeAdapter } from './antigravity-ide.adapter';
import { HookDecisionResponse } from './antigravity.types';

@Injectable()
export class AntigravityApprovalService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AntigravityApprovalService.name);
  private readonly approvals = new Map<string, BridgeApproval>();
  private readonly waiting = new Map<string, WaitingApproval>();

  constructor(
    private readonly outbound: OutboundMessageService,
    private readonly audit: AuditService,
    @Optional()
    @InjectRepository(BridgeApproval)
    private readonly approvalRepo?: Repository<BridgeApproval>,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.approvalRepo) return;
    const rows = await this.approvalRepo.find({ where: { status: 'pending' } });
    for (const row of rows) {
      this.approvals.set(row.code, row);
    }
  }

  onModuleDestroy(): void {
    for (const entry of this.waiting.values()) {
      clearTimeout(entry.timer);
      entry.resolve({ decision: 'ask', reason: 'Bridge shutting down.' });
    }
    this.waiting.clear();
  }

  async requestAndWait(
    job: {
      id: string;
      userId: string;
      projectName: string;
      replyChatId: string | null;
    },
    toolName: string,
    args: Record<string, unknown> | undefined,
    ttlMs = APPROVAL_WAIT_TTL_MS,
    onStateChange?: (status: 'running' | 'awaiting_approval') => Promise<void>,
  ): Promise<HookDecisionResponse> {
    const code = generateApprovalCode(this.approvals);
    const approval = Object.assign(new BridgeApproval(), {
      id: randomUUID(),
      code,
      userId: job.userId,
      jobId: job.id,
      toolName: toolName.slice(0, 100),
      actionPreview: formatToolPreview(toolName, args),
      status: 'pending' as const,
      expiresAt: new Date(Date.now() + ttlMs),
      consumedAt: null,
      createdAt: new Date(),
    });
    await this.save(approval);
    await onStateChange?.('awaiting_approval');
    await this.audit.record({
      userId: job.userId,
      actor: 'antigravity_bridge',
      action: 'bridge.approval.requested',
      target: `job:${job.id}`,
      decision: 'allow',
      outcome: 'pending',
      metadata: { code, toolName },
    });
    if (job.replyChatId) {
      const secs = Math.max(1, Math.round(ttlMs / 1000));
      await this.outbound.enqueue({
        userId: job.userId,
        recipientSenderId: job.replyChatId,
        idempotencyKey: `ag-approval:${approval.id}`,
        text: [
          `⚠️ *${job.projectName}* needs approval`,
          `Tool: \`${toolName}\``,
          approval.actionPreview,
          '',
          `Reply *yes* (or 👍) to allow, or *no* (or 👎) to deny. (Ref: ${code}, ${secs}s)`,
        ].join('\n'),
        buttons: [
          [
            { text: '✅ Allow', command: `/allow ${code}` },
            { text: '🛑 Reject', command: `/reject ${code}` },
          ],
        ],
      });
    }
    return this.awaitDecision(approval, ttlMs, onStateChange);
  }

  async findForResolution(
    userId: string,
    codeArg?: string,
    belongsToChat?: (approval: BridgeApproval) => boolean,
  ): Promise<BridgeApproval | null> {
    if (!codeArg) return this.findLatestPending(userId, belongsToChat);
    const code = codeArg.trim().toUpperCase();
    const approval =
      this.approvals.get(code) ??
      (this.approvalRepo
        ? ((await this.approvalRepo.findOneBy({ code })) ?? undefined)
        : undefined);
    if (approval) this.approvals.set(approval.code, approval);
    if (
      !approval ||
      approval.userId !== userId ||
      (belongsToChat && !belongsToChat(approval))
    ) {
      // same error whether the approval is missing, owned by someone else, or belongs to a
      // different chat: nothing about another chat's pending approval leaks to this one
      throw new NotFoundException('Pending approval not found');
    }
    if (approval.status !== 'pending') {
      throw new ForbiddenException(
        `Approval ${code} already ${approval.status}`,
      );
    }
    if (approval.expiresAt.getTime() <= Date.now()) {
      approval.status = 'expired';
      await this.save(approval);
      throw new ForbiddenException(`Approval ${code} expired`);
    }
    return approval;
  }

  findLatestPending(
    userId: string,
    belongsToChat?: (approval: BridgeApproval) => boolean,
  ): BridgeApproval | null {
    const now = Date.now();
    let latest: BridgeApproval | null = null;
    for (const item of this.approvals.values()) {
      if (item.userId !== userId || item.status !== 'pending') continue;
      if (item.expiresAt.getTime() <= now) {
        item.status = 'expired';
        void this.save(item);
        continue;
      }
      if (belongsToChat && !belongsToChat(item)) continue;
      if (!latest || item.createdAt > latest.createdAt) latest = item;
    }
    return latest;
  }

  async consume(
    approval: BridgeApproval,
    decision: 'allow' | 'deny',
    chatId: string,
    onConsumed?: (jobId: string) => Promise<void>,
  ): Promise<ApprovalResolutionResult> {
    approval.status = decision === 'allow' ? 'allowed' : 'denied';
    approval.consumedAt = new Date();
    await this.save(approval);
    await onConsumed?.(approval.jobId);
    const entry = this.waiting.get(approval.code);
    if (entry) {
      clearTimeout(entry.timer);
      this.waiting.delete(approval.code);
      entry.resolve(
        decision === 'allow'
          ? { decision: 'allow' }
          : { decision: 'deny', reason: 'Denied remotely.' },
      );
    }
    await this.audit.record({
      userId: approval.userId,
      actor: `${platformOf(chatId)}_user`,
      action: 'bridge.approval.resolved',
      target: `job:${approval.jobId}`,
      decision,
      outcome: approval.status,
      metadata: { code: approval.code, toolName: approval.toolName },
    });
    return {
      ok: true,
      mode: 'hook',
      decision,
      code: approval.code,
      toolName: approval.toolName,
    };
  }

  cancelWaitingForJob(jobId: string, reason: string): void {
    for (const [code, entry] of this.waiting.entries()) {
      if (entry.jobId !== jobId) continue;
      clearTimeout(entry.timer);
      this.waiting.delete(code);
      if (entry.approval.status === 'pending') {
        entry.approval.status = 'expired';
        void this.save(entry.approval);
      }
      entry.resolve({ decision: 'deny', reason });
    }
  }

  async answerIdePromptFallback(
    ide: AntigravityIdeAdapter,
    projectWindows: ProjectWindowStatus[],
    activeProjectId: string | undefined,
    decision: 'allow' | 'deny',
  ): Promise<ApprovalResolutionResult> {
    const candidates = projectWindows
      .filter((c) => c.window !== null)
      .sort((a, b) =>
        a.project.id === activeProjectId
          ? -1
          : b.project.id === activeProjectId
            ? 1
            : 0,
      );
    for (const item of candidates) {
      const status = await ide.getStatus(item.window!);
      if (status.pendingPrompts.length === 0) continue;
      const ans = await ide.answerVisiblePrompt(item.window!, decision);
      if (ans.ok) {
        return {
          ok: true,
          mode: 'ide_prompt',
          decision,
          clickedText: ans.clickedText,
        };
      }
    }
    throw new NotFoundException(
      'No pending approval or open IDE prompt found.',
    );
  }

  private awaitDecision(
    approval: BridgeApproval,
    ttlMs: number,
    onStateChange?: (status: 'running' | 'awaiting_approval') => Promise<void>,
  ): Promise<HookDecisionResponse> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(approval.code);
        void (async () => {
          if (approval.status === 'pending') {
            approval.status = 'expired';
            await this.save(approval);
          }
          await onStateChange?.('running');
        })().finally(() =>
          resolve({
            decision: 'ask',
            reason: 'Timed out waiting for remote approval; confirm in IDE.',
          }),
        );
      }, ttlMs);
      timer.unref?.();
      this.waiting.set(approval.code, {
        resolve,
        timer,
        approval,
        jobId: approval.jobId,
      });
    });
  }

  private async save(approval: BridgeApproval): Promise<void> {
    this.approvals.set(approval.code, approval);
    if (this.approvalRepo) {
      await this.approvalRepo.save(approval).catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Failed to persist approval ${approval.code}: ${msg}`);
      });
    }
  }
}
