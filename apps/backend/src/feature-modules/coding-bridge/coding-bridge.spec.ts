import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as path from 'node:path';
import { AuditService } from '../automation/audit/audit.service';
import { ApprovalService } from '../productivity/approval.service';
import { BridgeHubService } from './bridge-hub.service';
import { ProjectRegistryService } from './project-registry.service';

describe('CodingBridge (Sprint 4 / M3)', () => {
  const auditMock = {
    record: jest.fn(async () => undefined),
  } as unknown as AuditService;

  describe('ProjectRegistryService (WHATSAPP-26)', () => {
    it('enforces absolute paths, rejects path traversal, and isolates by user', () => {
      const registry = new ProjectRegistryService();
      const root = path.resolve('/workspace/whatsapp-bot');

      expect(() =>
        registry.register({
          userId: 'alice',
          name: 'bad-rel',
          rootPath: 'relative/path',
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        registry.register({
          userId: 'alice',
          name: 'bad-trav',
          rootPath: `${root}/../secrets`,
        }),
      ).toThrow(BadRequestException);

      const proj = registry.register({
        userId: 'alice',
        name: 'bot',
        rootPath: root,
        runner: 'antigravity',
      });

      // Cross-user isolation
      expect(() => registry.getForUser('bob', proj.id)).toThrow(
        NotFoundException,
      );

      // Safe subpath allowed; traversal rejected
      const ok = registry.resolveSafeWorkingDir('alice', proj.id, 'backend');
      expect(ok.workingDir).toBe(path.resolve(root, 'backend'));
      expect(() =>
        registry.resolveSafeWorkingDir('alice', proj.id, '../../etc/passwd'),
      ).toThrow(BadRequestException);
    });
  });

  describe('BridgeHubService (WHATSAPP-25 / 27 / 28)', () => {
    it('requires single-use approval, authenticates workers, runs lifecycle, and cancels', async () => {
      const registry = new ProjectRegistryService();
      const approvals = new ApprovalService(auditMock);
      const hub = new BridgeHubService(registry, approvals, auditMock);

      const root = path.resolve('/workspace/app');
      const proj = registry.register({
        userId: 'alice',
        name: 'app',
        rootPath: root,
        runner: 'claude',
      });

      // Unapproved job rejected (AT-14)
      await expect(
        hub.enqueueJob({
          userId: 'alice',
          correlationId: 'c1',
          projectId: proj.id,
          prompt: 'Fix tests',
        }),
      ).rejects.toThrow(ForbiddenException);

      // Mint worker token and verify auth
      const { workerToken } = hub.mintWorkerToken('alice', 'kirti-laptop');
      expect(() => hub.authenticateWorker('wrk_invalid')).toThrow(
        UnauthorizedException,
      );
      const worker = hub.authenticateWorker(workerToken);
      expect(hub.recordHeartbeat(worker).ok).toBe(true);
      expect(hub.listWorkersForUser('alice')[0].online).toBe(true);
      expect(hub.listWorkersForUser('bob')).toEqual([]);

      // Approve and enqueue job
      const payload = {
        projectId: proj.id,
        workingDir: root,
        prompt: 'Fix tests',
      };
      const approval = await approvals.create({
        userId: 'alice',
        correlationId: 'c2',
        integrationId: proj.id,
        action: 'bridge.run_job',
        preview: 'Run Claude on app',
        payload,
      });
      const { executionToken } = await approvals.consume({
        userId: 'alice',
        correlationId: 'c3',
        code: approval.code,
        payload,
      });

      const job = await hub.enqueueJob({
        userId: 'alice',
        correlationId: 'c4',
        projectId: proj.id,
        prompt: 'Fix tests',
        executionToken,
      });
      expect(job.status).toBe('queued');

      // Worker claims, streams progress, completes
      const claimed = hub.claimNextJob(worker);
      expect(claimed?.id).toBe(job.id);
      expect(claimed?.status).toBe('running');

      hub.updateJobFromWorker(worker, job.id, { logLine: 'Running jest...' });
      hub.cancelJob('alice', job.id);
      const hb = hub.recordHeartbeat(worker);
      expect(hb.cancelJobId).toBe(job.id);

      hub.updateJobFromWorker(worker, job.id, {
        status: 'cancelled',
        summary: 'Cancelled by user',
      });
      const summary = hub.summarizeWork('alice');
      expect(summary.workersOnline).toBe(1);
      expect(summary.runningJobs).toHaveLength(0);
      expect(summary.recentJobs[0].status).toBe('cancelled');
    });

    it('pushes the job result through the platform-aware sender (WHATSAPP-54)', async () => {
      const registry = new ProjectRegistryService();
      const approvals = new ApprovalService(auditMock);
      const sender = { sendText: jest.fn(async () => undefined) };
      const hub = new BridgeHubService(registry, approvals, auditMock, sender);

      const root = path.resolve('/workspace/app');
      const proj = registry.register({
        userId: 'alice',
        name: 'app',
        rootPath: root,
        runner: 'claude',
      });

      const { workerToken } = hub.mintWorkerToken('alice', 'kirti-laptop');
      const worker = hub.authenticateWorker(workerToken);

      const payload = {
        projectId: proj.id,
        workingDir: root,
        prompt: 'Fix tests',
        chatId: 'telegram:42',
      };
      const approval = await approvals.create({
        userId: 'alice',
        correlationId: 'c1',
        integrationId: proj.id,
        action: 'bridge.run_job',
        preview: 'Run Claude on app',
        payload,
      });
      const { executionToken } = await approvals.consume({
        userId: 'alice',
        correlationId: 'c2',
        code: approval.code,
        payload,
      });

      const job = await hub.enqueueJob({
        userId: 'alice',
        correlationId: 'c3',
        projectId: proj.id,
        prompt: 'Fix tests',
        replyChatId: 'telegram:42',
        executionToken,
      });
      hub.claimNextJob(worker);

      hub.updateJobFromWorker(worker, job.id, {
        status: 'completed',
        summary: 'All green',
      });
      await Promise.resolve();

      expect(sender.sendText).toHaveBeenCalledTimes(1);
      expect(sender.sendText).toHaveBeenCalledWith(
        'telegram:42',
        expect.stringContaining('completed'),
        `bridge-result:${job.id}`,
      );
    });
  });
});
