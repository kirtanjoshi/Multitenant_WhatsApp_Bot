import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { UserContext } from '../../core/context/user-context';
import { Public } from '../../utils/decorators/public.decorator';
import { ContextTokenService } from '../control-plane/context-token.service';
import { InternalServiceGuard } from '../control-plane/internal-service.guard';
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
  listJobs() {
    return this.hub.listJobsForUser(this.requireUserId());
  }

  @Post('jobs/:id/cancel')
  @HttpCode(HttpStatus.OK)
  cancelJob(@Param('id') id: string) {
    return this.hub.cancelJob(this.requireUserId(), id);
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
    private readonly hub: BridgeHubService,
  ) {}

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
