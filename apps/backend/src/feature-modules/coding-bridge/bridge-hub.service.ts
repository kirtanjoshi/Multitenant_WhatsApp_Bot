import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { AuditService } from '../automation/audit/audit.service';
import {
  MESSAGE_SENDER,
  MessageSender,
} from '../automation/outbound/message-sender';
import { ApprovalService } from '../productivity/approval.service';
import {
  CodingRunner,
  ProjectRegistryService,
} from './project-registry.service';

export type CodingJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface WorkerSession {
  workerId: string;
  userId: string;
  label: string;
  tokenHash: string;
  lastHeartbeatAt: number | null;
  activeJobId: string | null;
}

export interface CodingJob {
  id: string;
  userId: string;
  projectId: string;
  projectName: string;
  workingDir: string;
  runner: CodingRunner;
  antigravityProjectId?: string;
  replyChatId?: string;
  prompt: string;
  status: CodingJobStatus;
  workerId: string | null;
  cancelRequested: boolean;
  exitCode: number | null;
  summary: string | null;
  logTail: string[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

const WORKER_ONLINE_MS = 30_000;
const MAX_LOG_LINES = 40;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * Control-plane Coding Bridge Hub (WHATSAPP-25, WHATSAPP-28):
 * - Authenticates outbound laptop workers with per-user hashed tokens
 * - Tracks worker heartbeats and evidence-based job state
 * - Requires a single-use approval executionToken before queueing any job
 */
@Injectable()
export class BridgeHubService {
  private readonly logger = new Logger(BridgeHubService.name);
  private readonly workers = new Map<string, WorkerSession>();
  private readonly workersByHash = new Map<string, WorkerSession>();
  private readonly jobs = new Map<string, CodingJob>();

  constructor(
    private readonly projects: ProjectRegistryService,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
    @Optional()
    @Inject(MESSAGE_SENDER)
    private readonly sender?: MessageSender,
  ) {}

  mintWorkerToken(
    userId: string,
    label = 'laptop-worker',
  ): { workerId: string; label: string; workerToken: string } {
    const workerId = randomUUID();
    const workerToken = `wrk_${randomBytes(24).toString('hex')}`;
    const tokenHash = sha256(workerToken);
    const session: WorkerSession = {
      workerId,
      userId,
      label: label.trim() || 'laptop-worker',
      tokenHash,
      lastHeartbeatAt: null,
      activeJobId: null,
    };
    this.workers.set(workerId, session);
    this.workersByHash.set(tokenHash, session);
    return { workerId, label: session.label, workerToken };
  }

  authenticateWorker(rawToken: string | undefined): WorkerSession {
    if (!rawToken || !rawToken.startsWith('wrk_')) {
      throw new UnauthorizedException('Invalid worker token');
    }
    const found = this.workersByHash.get(sha256(rawToken));
    if (!found) throw new UnauthorizedException('Unknown worker token');
    return found;
  }

  recordHeartbeat(worker: WorkerSession): { ok: true; cancelJobId: string | null } {
    worker.lastHeartbeatAt = Date.now();
    const active = worker.activeJobId
      ? this.jobs.get(worker.activeJobId)
      : undefined;
    return {
      ok: true,
      cancelJobId: active?.cancelRequested ? active.id : null,
    };
  }

  listWorkersForUser(userId: string) {
    const now = Date.now();
    return [...this.workers.values()]
      .filter((w) => w.userId === userId)
      .map((w) => ({
        workerId: w.workerId,
        label: w.label,
        online:
          w.lastHeartbeatAt !== null && now - w.lastHeartbeatAt < WORKER_ONLINE_MS,
        lastHeartbeatAt: w.lastHeartbeatAt
          ? new Date(w.lastHeartbeatAt).toISOString()
          : null,
        activeJobId: w.activeJobId,
      }));
  }

  async enqueueJob(input: {
    userId: string;
    correlationId: string;
    projectId: string;
    subPath?: string;
    replyChatId?: string;
    prompt: string;
    executionToken?: string;
  }): Promise<CodingJob> {
    const prompt = input.prompt?.trim();
    if (!prompt) throw new BadRequestException('Prompt is required');

    const { project, workingDir } = this.projects.resolveSafeWorkingDir(
      input.userId,
      input.projectId,
      input.subPath,
    );

    const approvalPayload = {
      projectId: project.id,
      workingDir,
      prompt,
      ...(input.replyChatId ? { chatId: input.replyChatId } : {}),
    };
    const approved =
      Boolean(input.executionToken) &&
      this.approvals.verifyExecutionToken(
        input.executionToken!,
        input.userId,
        project.id,
        'bridge.run_job',
        approvalPayload,
      );
    if (!approved) {
      throw new ForbiddenException(
        'Coding jobs require a valid single-use approval token',
      );
    }

    const job: CodingJob = {
      id: randomUUID(),
      userId: input.userId,
      projectId: project.id,
      projectName: project.name,
      workingDir,
      runner: project.runner,
      antigravityProjectId: project.antigravityProjectId,
      replyChatId: input.replyChatId,
      prompt,
      status: 'queued',
      workerId: null,
      cancelRequested: false,
      exitCode: null,
      summary: null,
      logTail: [],
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
    };
    this.jobs.set(job.id, job);
    await this.audit.record({
      userId: input.userId,
      actor: 'bridge_hub',
      action: 'bridge.job.queued',
      target: `project:${project.id}`,
      decision: 'allow',
      outcome: 'queued',
      correlationId: input.correlationId,
      metadata: { jobId: job.id, runner: project.runner },
    });
    return job;
  }

  /** Worker claims the oldest queued job belonging to its owner. */
  claimNextJob(worker: WorkerSession): CodingJob | null {
    worker.lastHeartbeatAt = Date.now();
    if (worker.activeJobId) return null;
    for (const job of this.jobs.values()) {
      if (job.userId === worker.userId && job.status === 'queued') {
        job.status = 'running';
        job.workerId = worker.workerId;
        job.startedAt = new Date().toISOString();
        worker.activeJobId = job.id;
        return job;
      }
    }
    return null;
  }

  updateJobFromWorker(
    worker: WorkerSession,
    jobId: string,
    update: {
      status?: 'running' | 'completed' | 'failed' | 'cancelled';
      logLine?: string;
      summary?: string;
      exitCode?: number;
    },
  ): { job: CodingJob; cancelRequested: boolean } {
    worker.lastHeartbeatAt = Date.now();
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== worker.userId || job.workerId !== worker.workerId) {
      throw new NotFoundException('Job not assigned to this worker');
    }
    if (update.logLine) {
      job.logTail = [...job.logTail, update.logLine.slice(0, 300)].slice(
        -MAX_LOG_LINES,
      );
    }
    if (update.summary !== undefined) {
      job.summary = update.summary.slice(0, 2000);
    }
    if (update.exitCode !== undefined) {
      job.exitCode = update.exitCode;
    }
    if (
      update.status === 'completed' ||
      update.status === 'failed' ||
      update.status === 'cancelled'
    ) {
      job.status = update.status;
      job.finishedAt = new Date().toISOString();
      if (worker.activeJobId === job.id) worker.activeJobId = null;
      if (job.replyChatId && this.sender) {
        const icon =
          update.status === 'completed'
            ? '✅'
            : update.status === 'cancelled'
              ? '🛑'
              : '❌';
        const msg = `${icon} *${job.projectName}* (${job.runner}) — ${update.status}\n\n${job.summary || 'Finished.'}`;
        void this.sender
          .sendText(
            job.replyChatId,
            msg.slice(0, 3500),
            `bridge-result:${job.id}`,
          )
          .catch((e) =>
            this.logger.warn(`Could not push job result: ${e.message}`),
          );
      }
    }
    return { job, cancelRequested: job.cancelRequested };
  }

  cancelJob(userId: string, jobId: string): CodingJob {
    const job = this.getJobForUser(userId, jobId);
    if (job.status === 'queued') {
      job.status = 'cancelled';
      job.finishedAt = new Date().toISOString();
      job.cancelRequested = true;
      return job;
    }
    if (job.status === 'running') {
      job.cancelRequested = true;
      return job;
    }
    return job;
  }

  getJobForUser(userId: string, jobId: string): CodingJob {
    const job = this.jobs.get(jobId);
    if (!job || job.userId !== userId) {
      throw new NotFoundException('Job not found');
    }
    return job;
  }

  listJobsForUser(userId: string): CodingJob[] {
    return [...this.jobs.values()]
      .filter((j) => j.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Evidence-based summary of current worker & job state (WHATSAPP-28). */
  summarizeWork(userId: string): {
    workersOnline: number;
    runningJobs: CodingJob[];
    recentJobs: CodingJob[];
  } {
    const workers = this.listWorkersForUser(userId);
    const jobs = this.listJobsForUser(userId);
    return {
      workersOnline: workers.filter((w) => w.online).length,
      runningJobs: jobs.filter((j) => j.status === 'running'),
      recentJobs: jobs.slice(0, 10),
    };
  }
}
