import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditService } from '../../automation/audit/audit.service';
import { OutboundMessageService } from '../../automation/outbound/outbound-message.service';
import { BridgeApproval } from '../entities/bridge-approval.entity';
import { BridgeJob } from '../entities/bridge-job.entity';
import { ProjectRegistryService } from '../project-registry.service';
import { AntigravityApprovalService } from './antigravity-approval.service';
import * as H from './antigravity-bridge.helpers';
import { AntigravityIdeAdapter } from './antigravity-ide.adapter';
import {
  AntigravityWindow,
  BridgeJobStatus,
  HookDecisionResponse,
  IdeConversationSummary,
  PreInvocationHookPayload,
  PreToolUseHookPayload,
  StopHookPayload,
} from './antigravity.types';
import { SubmitGuard } from './submit-guard';

export type {
  ApprovalResolutionResult,
  ProjectWindowStatus,
  SubmitPromptInput,
} from './antigravity-bridge.helpers';
export { APPROVAL_WAIT_TTL_MS } from './antigravity-bridge.helpers';

@Injectable()
export class AntigravityBridgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AntigravityBridgeService.name);
  private readonly jobs = new Map<string, BridgeJob>();
  private readonly transcripts = new Map<string, string>();
  private readonly approvalMgr: AntigravityApprovalService;
  private readonly submitGuard = new SubmitGuard();

  constructor(
    private readonly projects: ProjectRegistryService,
    private readonly ide: AntigravityIdeAdapter,
    private readonly outbound: OutboundMessageService,
    private readonly audit: AuditService,
    @Optional()
    @InjectRepository(BridgeJob)
    private readonly jobRepo?: Repository<BridgeJob>,
    @Optional()
    @InjectRepository(BridgeApproval)
    approvalRepo?: Repository<BridgeApproval>,
    @Optional() approvalMgr?: AntigravityApprovalService,
  ) {
    this.approvalMgr =
      approvalMgr ??
      new AntigravityApprovalService(outbound, audit, approvalRepo);
  }

  async onModuleInit(): Promise<void> {
    if (this.jobRepo) {
      const rows = await this.jobRepo.find({
        order: { createdAt: 'DESC' },
        take: 200,
      });
      for (const row of rows) this.jobs.set(row.id, row);
    }
    await this.approvalMgr.onModuleInit();
  }

  onModuleDestroy(): void {
    this.approvalMgr.onModuleDestroy();
  }

  async submitPrompt(input: H.SubmitPromptInput): Promise<BridgeJob> {
    const prompt = input.prompt?.trim();
    if (!prompt) throw new BadRequestException('Prompt is required');

    const { project, workingDir } = this.projects.resolveSafeWorkingDir(
      input.userId,
      input.projectId,
    );
    const release = this.submitGuard.acquire(
      this.jobs.values(),
      input.userId,
      project,
      input.newChat ? null : input.conversationId,
    );
    try {
      const win = await H.requireIdeWindow(this.ide, project.name, workingDir);
      const job = H.createRunningBridgeJob(input, project, workingDir, prompt);
      await this.saveJob(job);

      try {
        const sent = await this.ide.sendPrompt(win, prompt, {
          newChat: input.newChat,
        });
        if (!sent.ok) throw new Error(sent.reason || 'Failed to send prompt');
      } catch (err) {
        return await this.failJob(
          job,
          err instanceof Error ? err.message : String(err),
        );
      }

      await this.audit.record({
        userId: input.userId,
        actor: 'antigravity_bridge',
        action: 'bridge.antigravity.submitted',
        target: `project:${project.id}`,
        decision: 'allow',
        outcome: 'running',
        correlationId: input.correlationId,
        metadata: { jobId: job.id, newChat: Boolean(input.newChat) },
      });
      return job;
    } finally {
      release();
    }
  }

  async handleHookEvent(
    payload: PreInvocationHookPayload | StopHookPayload,
  ): Promise<Record<string, never>> {
    const ev = (payload.hookEventName ?? '').toLowerCase();
    if (
      ev === 'preinvocation' ||
      ev === 'pre_invocation' ||
      'invocationNum' in payload
    ) {
      const job = H.matchHookJob(this.jobs.values(), payload, true);
      if (job) {
        if (payload.transcriptPath)
          this.transcripts.set(job.id, payload.transcriptPath);
        if (payload.conversationId && !job.conversationId) {
          job.conversationId = payload.conversationId;
          await this.saveJob(job);
        }
      }
    } else if (
      ev === 'stop' ||
      'terminationReason' in payload ||
      'fullyIdle' in payload
    ) {
      await this.handleStop(payload as StopHookPayload);
    }
    return {};
  }

  async handlePreToolUseWait(
    payload: PreToolUseHookPayload,
    ttlMs = H.APPROVAL_WAIT_TTL_MS,
  ): Promise<HookDecisionResponse> {
    const job = H.matchHookJob(this.jobs.values(), payload, false);
    const tool = payload.toolCall?.name?.trim() ?? '';
    if (!job || !tool || H.isReadOnlyTool(tool)) return {};
    return this.approvalMgr.requestAndWait(
      job,
      tool,
      payload.toolCall?.args,
      ttlMs,
      (s) => this.setJobApprovalState(job, s),
    );
  }

  hasPendingApproval(userId: string, chatId: string): boolean {
    const belongsToChat = H.approvalBelongsToChat(this.jobs, chatId);
    return Boolean(this.approvalMgr.findLatestPending(userId, belongsToChat));
  }

  async resolveApproval(
    userId: string,
    chatId: string,
    codeArg: string | undefined,
    decision: 'allow' | 'deny',
  ): Promise<H.ApprovalResolutionResult> {
    const approval = await this.approvalMgr.findForResolution(
      userId,
      codeArg,
      H.approvalBelongsToChat(this.jobs, chatId),
    );
    const onConsumed = async (jobId: string) => {
      const job = this.jobs.get(jobId);
      if (job) await this.setJobApprovalState(job, 'running');
    };
    if (approval) {
      return this.approvalMgr.consume(approval, decision, chatId, onConsumed);
    }
    if (codeArg) throw new NotFoundException('Pending approval not found');
    const active = H.findActiveUserJob(this.jobs.values(), userId);
    if (active && active.replyChatId && active.replyChatId !== chatId) {
      // the open IDE prompt belongs to a different chat's job; never click it from here
      throw new NotFoundException('No pending approval for this chat.');
    }
    return this.approvalMgr.answerIdePromptFallback(
      this.ide,
      await this.listProjectsWithWindows(userId),
      active?.projectId,
      decision,
    );
  }

  async listProjectsWithWindows(
    userId: string,
  ): Promise<H.ProjectWindowStatus[]> {
    const windows = await this.ide
      .listWindows()
      .catch(() => [] as AntigravityWindow[]);
    return this.projects.listForUser(userId).map((project) => {
      const window = H.matchWindowForProject(project, windows);
      return {
        project,
        window,
        online: Boolean(window),
        activeJob:
          H.findActiveUserJob(this.jobs.values(), userId, project.id) ?? null,
      };
    });
  }

  async listChats(
    userId: string,
    projectId: string,
  ): Promise<IdeConversationSummary[]> {
    return this.ide.listConversations(
      await this.projectWindow(userId, projectId),
    );
  }

  async switchChat(userId: string, projectId: string, selector: string) {
    return this.ide.switchConversation(
      await this.projectWindow(userId, projectId),
      selector,
    );
  }

  async getStatus(
    userId: string,
    projectId: string | undefined,
    chatId: string,
  ) {
    const project = projectId
      ? this.projects.getForUser(userId, projectId)
      : null;
    const activeJob =
      H.findActiveUserJob(this.jobs.values(), userId, project?.id) ?? null;
    const win = await H.tryResolveIdeWindow(
      this.ide,
      project?.rootPath ?? activeJob?.workingDir,
    );
    const isMine = H.approvalBelongsToChat(this.jobs, chatId);
    return {
      project,
      activeJob,
      pendingApproval: this.approvalMgr.findLatestPending(userId, isMine),
      ide: win ? await this.ide.getStatus(win).catch(() => null) : null,
    };
  }

  async stopActive(userId: string, projectId?: string) {
    const activeJob =
      H.findActiveUserJob(this.jobs.values(), userId, projectId) ?? null;
    const dir =
      activeJob?.workingDir ??
      (projectId
        ? this.projects.getForUser(userId, projectId).rootPath
        : undefined);
    const { ideOutcome, reason } = await H.stopIdeGeneration(this.ide, dir);
    if (activeJob) {
      this.approvalMgr.cancelWaitingForJob(activeJob.id, 'Stopped via /stop');
      Object.assign(activeJob, {
        status: 'cancelled',
        finishedAt: new Date(),
        summary: activeJob.summary ?? 'Stopped by user.',
      });
      await this.saveJob(activeJob);
      this.transcripts.delete(activeJob.id);
    }
    return { stoppedJob: activeJob, ideOutcome, reason };
  }

  async listJobsForUser(userId: string): Promise<BridgeJob[]> {
    if (this.jobRepo) {
      const rows = await this.jobRepo.find({
        where: { userId },
        order: { createdAt: 'DESC' },
        take: 100,
      });
      for (const row of rows) this.jobs.set(row.id, row);
    }
    return [...this.jobs.values()]
      .filter((j) => j.userId === userId)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
  }

  async cancelJobById(userId: string, jobId: string): Promise<BridgeJob> {
    const job =
      this.jobs.get(jobId) ??
      (this.jobRepo
        ? ((await this.jobRepo.findOneBy({ id: jobId, userId })) ?? undefined)
        : undefined);
    if (!job || job.userId !== userId)
      throw new NotFoundException('Job not found');
    if (H.isActiveJobStatus(job.status) || job.status === 'queued')
      await this.stopActive(userId, job.projectId);
    return this.jobs.get(job.id) ?? job;
  }

  private async handleStop(payload: StopHookPayload): Promise<void> {
    const job = H.matchHookJob(this.jobs.values(), payload, true);
    if (!job || payload.fullyIdle === false) return;

    const win = await H.tryResolveIdeWindow(this.ide, job.workingDir);
    const reply = await this.ide.readLatestReply(
      payload.transcriptPath ?? this.transcripts.get(job.id) ?? null,
      win,
    );
    const status = H.resolveStopOutcome(
      payload.terminationReason,
      payload.error,
    );

    this.approvalMgr.cancelWaitingForJob(job.id, 'Job finished.');
    Object.assign(job, {
      status,
      finishedAt: new Date(),
      error: payload.error ? payload.error.slice(0, 500) : null,
      summary: (
        reply ??
        payload.error ??
        (status === 'cancelled' ? 'Cancelled.' : 'Finished.')
      ).slice(0, 4000),
    });
    await this.saveJob(job);
    this.transcripts.delete(job.id);
    await this.audit.record({
      userId: job.userId,
      actor: 'antigravity_bridge',
      action: 'bridge.job.finished',
      target: `job:${job.id}`,
      decision: 'allow',
      outcome: status,
    });
    if (job.replyChatId) {
      await this.outbound.enqueue({
        userId: job.userId,
        recipientSenderId: job.replyChatId,
        idempotencyKey: `ag-job-reply:${job.id}`,
        text: H.formatStopReplyText(job.projectName, status, reply, job.error),
      });
    }
  }

  private projectWindow(
    userId: string,
    projectId: string,
  ): Promise<AntigravityWindow> {
    const { project, workingDir } = this.projects.resolveSafeWorkingDir(
      userId,
      projectId,
    );
    return H.requireIdeWindow(this.ide, project.name, workingDir);
  }

  private async setJobApprovalState(
    job: BridgeJob,
    status: 'running' | 'awaiting_approval',
  ): Promise<void> {
    if (status === 'awaiting_approval' || job.status === 'awaiting_approval') {
      job.status = status;
      await this.saveJob(job);
    }
  }

  private async failJob(job: BridgeJob, reason: string): Promise<never> {
    Object.assign(job, {
      status: 'failed' as BridgeJobStatus,
      error: reason.slice(0, 500),
      finishedAt: new Date(),
    });
    await this.saveJob(job);
    throw new BadRequestException(`Failed to send prompt: ${job.error}`);
  }

  private async saveJob(job: BridgeJob): Promise<void> {
    this.jobs.set(job.id, job);
    await this.jobRepo
      ?.save(job)
      .catch((e: unknown) => this.logger.warn(`Save job ${job.id}: ${e}`));
  }
}
