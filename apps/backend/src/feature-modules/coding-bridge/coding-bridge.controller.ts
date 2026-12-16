import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Optional,
  Param,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { UserContext } from '../../core/context/user-context';
import { Public } from '../../utils/decorators/public.decorator';
import { ContextTokenService } from '../control-plane/context-token.service';
import { InternalServiceGuard } from '../control-plane/internal-service.guard';
import { ApprovalService } from '../productivity/approval.service';
import { AntigravityBridgeService } from './antigravity/antigravity-bridge.service';
import { BridgeHubService } from './bridge-hub.service';
import {
  CodingRunner,
  ProjectRegistryService,
} from './project-registry.service';

/** User/Dashboard JWT endpoints for managing projects, worker tokens, and jobs. */
@Controller('bridge')
export class CodingBridgeController {
  constructor(
    private readonly userContext: UserContext,
    private readonly projects: ProjectRegistryService,
    private readonly hub: BridgeHubService,
    @Optional() private readonly antigravity?: AntigravityBridgeService,
  ) {}

  private requireUserId(): string {
    const id = this.userContext.getUserId();
    if (!id) throw new UnauthorizedException();
    return id;
  }

  @Get('projects')
  listProjects() {
    return this.projects.listForUser(this.requireUserId());
  }

  @Post('projects')
  registerProject(
    @Body()
    body: {
      name: string;
      rootPath: string;
      runner?: CodingRunner;
      antigravityProjectId?: string;
    },
  ) {
    return this.projects.register({
      userId: this.requireUserId(),
      name: body.name,
      rootPath: body.rootPath,
      runner: body.runner,
      antigravityProjectId: body.antigravityProjectId,
    });
  }

  @Delete('projects/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeProject(@Param('id') id: string) {
    this.projects.remove(this.requireUserId(), id);
  }

  @Get('workers')
  listWorkers() {
    return this.hub.listWorkersForUser(this.requireUserId());
  }

  @Post('workers/token')
  mintWorkerToken(@Body() body: { label?: string }) {
    return this.hub.mintWorkerToken(this.requireUserId(), body?.label);
  }

  @Get('jobs')
  async listJobs() {
    const userId = this.requireUserId();
    const hubJobs = this.hub.listJobsForUser(userId);
    if (!this.antigravity) return hubJobs;
    const agJobs = await this.antigravity.listJobsForUser(userId);
    const seen = new Set(agJobs.map((j) => j.id));
    const merged = [...agJobs, ...hubJobs.filter((j) => !seen.has(j.id))];
    return merged.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  @Post('jobs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancelJob(@Param('id') id: string) {
    const userId = this.requireUserId();
    try {
      return this.hub.cancelJob(userId, id);
    } catch (err) {
      if (!(err instanceof NotFoundException) || !this.antigravity) {
        throw err;
      }
      return this.antigravity.cancelJobById(userId, id);
    }
  }
}

/** Outbound laptop worker endpoints authenticated by per-user hashed worker token. */
@Public()
@Controller('bridge/worker')
export class BridgeWorkerController {
  constructor(private readonly hub: BridgeHubService) {}

  private auth(header?: string) {
    const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
    return this.hub.authenticateWorker(token);
  }

  @Post('heartbeat')
  @HttpCode(HttpStatus.OK)
  heartbeat(@Headers('authorization') authHeader?: string) {
    return this.hub.recordHeartbeat(this.auth(authHeader));
  }

  @Post('poll')
  @HttpCode(HttpStatus.OK)
  poll(@Headers('authorization') authHeader?: string) {
    return { job: this.hub.claimNextJob(this.auth(authHeader)) };
  }

  @Post('jobs/:id/update')
  @HttpCode(HttpStatus.OK)
  updateJob(
    @Headers('authorization') authHeader: string | undefined,
    @Param('id') id: string,
    @Body()
    body: {
      status?: 'running' | 'completed' | 'failed' | 'cancelled';
      logLine?: string;
      summary?: string;
      exitCode?: number;
    },
  ) {
    return this.hub.updateJobFromWorker(this.auth(authHeader), id, body ?? {});
  }
}

/** Internal n8n endpoints for WhatsApp coding job dispatch, status, and cancel. */
@Public()
@UseGuards(InternalServiceGuard)
@Controller('internal/bridge')
export class InternalBridgeController {
  constructor(
    private readonly contextTokens: ContextTokenService,
    private readonly projects: ProjectRegistryService,
    private readonly approvals: ApprovalService,
    private readonly hub: BridgeHubService,
  ) {}

  @Post('request')
  @HttpCode(HttpStatus.OK)
  async requestJobApproval(
    @Headers('x-context-token') token: string | undefined,
    @Body() body: { projectName?: string; prompt?: string; chatId?: string },
  ) {
    const ctx = this.contextTokens.verify(token);
    const projectName = body?.projectName?.trim();
    const prompt = body?.prompt?.trim();
    if (!projectName || !prompt) {
      throw new BadRequestException('Use format: code <projectName>: <prompt>');
    }
    const list = this.projects.listForUser(ctx.userId);
    const project = list.find(
      (p) => p.name.toLowerCase() === projectName.toLowerCase(),
    );
    if (!project) {
      const names = list.map((p) => p.name).join(', ') || '(none)';
      throw new BadRequestException(
        `Unknown project "${projectName}". Registered projects: ${names}`,
      );
    }
    const payload = {
      projectId: project.id,
      workingDir: project.rootPath,
      prompt,
      ...(body?.chatId ? { chatId: body.chatId } : {}),
    };
    const preview = `Run ${project.runner} job on *${project.name}*:\n"${prompt.slice(0, 200)}"`;
    const created = await this.approvals.create({
      userId: ctx.userId,
      correlationId: ctx.correlationId,
      integrationId: project.id,
      action: 'bridge.run_job',
      preview,
      payload,
    });
    const online = this.hub
      .listWorkersForUser(ctx.userId)
      .filter((w) => w.online).length;
    const workerNote =
      online > 0
        ? `(${online} laptop worker online)`
        : '(Note: no laptop worker online right now — job will queue until it connects)';
    return {
      code: created.code,
      replyText: `Approval required (expires in 10 min):\n${preview}\n${workerNote}\n\nReply *YES* (or confirm ${created.code}) to run, or *NO* to cancel.`,
    };
  }

  @Post('confirm')
  @HttpCode(HttpStatus.OK)
  async confirmJobApproval(
    @Headers('x-context-token') token: string | undefined,
    @Body() body: { code?: string },
  ) {
    const ctx = this.contextTokens.verify(token);
    let code = body?.code?.trim();
    let payload: {
      projectId: string;
      workingDir: string;
      prompt: string;
      chatId?: string;
    };
    if (code) {
      payload = this.approvals.getPendingPayload(
        ctx.userId,
        code,
      ) as typeof payload;
    } else {
      const latest = this.approvals.getLatestPending(ctx.userId);
      if (!latest) {
        return { replyText: 'No pending approval to confirm.' };
      }
      code = latest.code;
      payload = latest.payload as typeof payload;
    }
    const { executionToken } = await this.approvals.consume({
      userId: ctx.userId,
      correlationId: ctx.correlationId,
      code,
      payload,
    });
    const job = await this.hub.enqueueJob({
      userId: ctx.userId,
      correlationId: ctx.correlationId,
      projectId: payload.projectId,
      replyChatId: payload.chatId,
      prompt: payload.prompt,
      executionToken,
    });
    return {
      job,
      replyText: `Working on *${job.projectName}* (${job.runner}, job *${job.id.slice(0, 8)}*)… I'll message you here as soon as it finishes.`,
    };
  }

  @Post('cancel-pending')
  @HttpCode(HttpStatus.OK)
  cancelPending(@Headers('x-context-token') token: string | undefined) {
    const ctx = this.contextTokens.verify(token);
    const code = this.approvals.cancelLatestPending(ctx.userId);
    return {
      cancelled: Boolean(code),
      replyText: code
        ? `Cancelled pending approval *${code}*.`
        : 'No pending approval to cancel.',
    };
  }

  @Post('jobs')
  enqueueJob(
    @Headers('x-context-token') token: string | undefined,
    @Body()
    body: {
      projectId: string;
      subPath?: string;
      prompt: string;
      executionToken?: string;
    },
  ) {
    const ctx = this.contextTokens.verify(token);
    return this.hub.enqueueJob({
      userId: ctx.userId,
      correlationId: ctx.correlationId,
      projectId: body.projectId,
      subPath: body.subPath,
      prompt: body.prompt,
      executionToken: body.executionToken,
    });
  }

  @Get('summary')
  summarize(@Headers('x-context-token') token: string | undefined) {
    const ctx = this.contextTokens.verify(token);
    return this.hub.summarizeWork(ctx.userId);
  }

  @Get('jobs/:id')
  getJob(
    @Headers('x-context-token') token: string | undefined,
    @Param('id') id: string,
  ) {
    const ctx = this.contextTokens.verify(token);
    return this.hub.getJobForUser(ctx.userId, id);
  }

  @Post('jobs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelJob(
    @Headers('x-context-token') token: string | undefined,
    @Param('id') id: string,
  ) {
    const ctx = this.contextTokens.verify(token);
    return this.hub.cancelJob(ctx.userId, id);
  }
}
