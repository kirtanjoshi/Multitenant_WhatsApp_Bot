import { ConflictException } from '@nestjs/common';
import { BridgeJob } from '../entities/bridge-job.entity';
import { createHarness } from './antigravity-bridge.test-harness';
import { SubmitGuard } from './submit-guard';

function activeJob(overrides: Partial<BridgeJob> = {}): BridgeJob {
  return Object.assign(new BridgeJob(), {
    id: 'job-1',
    userId: 'u1',
    projectId: 'p1',
    projectName: 'bot',
    workingDir: '/workspace/bot',
    runner: 'claude',
    replyChatId: '111@lid',
    conversationId: null,
    inboundMessageId: null,
    prompt: 'fix tests',
    status: 'running',
    summary: null,
    error: null,
    createdAt: new Date(),
    startedAt: new Date(),
    finishedAt: null,
    ...overrides,
  });
}

const PROJECT = { id: 'p1', name: 'bot' };

describe('SubmitGuard', () => {
  it('allows the first acquire and releases cleanly', () => {
    const guard = new SubmitGuard();
    const release = guard.acquire([], 'u1', PROJECT, null);
    expect(() => release()).not.toThrow();
  });

  it('blocks a second acquire for the same user+project while held', () => {
    const guard = new SubmitGuard();
    const release = guard.acquire([], 'u1', PROJECT, null);
    expect(() => guard.acquire([], 'u1', PROJECT, null)).toThrow(
      ConflictException,
    );
    release();
    expect(() => guard.acquire([], 'u1', PROJECT, null)).not.toThrow();
  });

  it('release is idempotent', () => {
    const guard = new SubmitGuard();
    const release = guard.acquire([], 'u1', PROJECT, null);
    release();
    release();
    expect(() => guard.acquire([], 'u1', PROJECT, null)).not.toThrow();
  });

  it('rejects when an active job already exists for the project, naming the platform', () => {
    const guard = new SubmitGuard();
    const jobs = [activeJob({ replyChatId: 'telegram:42' })];
    expect(() => guard.acquire(jobs, 'u1', PROJECT, null)).toThrow(
      ConflictException,
    );
    try {
      guard.acquire(jobs, 'u1', PROJECT, null);
      throw new Error('expected to throw');
    } catch (err) {
      expect((err as ConflictException).message).toBe(
        'A job is already running on "bot". Send /stop to cancel it first.' +
          ' It was started from telegram.',
      );
    }
  });

  it('omits the platform sentence when the active job has no replyChatId', () => {
    const guard = new SubmitGuard();
    const jobs = [activeJob({ replyChatId: null })];
    try {
      guard.acquire(jobs, 'u1', PROJECT, null);
      throw new Error('expected to throw');
    } catch (err) {
      expect((err as ConflictException).message).toBe(
        'A job is already running on "bot". Send /stop to cancel it first.',
      );
    }
  });
});

describe('AntigravityBridgeService.submitPrompt race (WHATSAPP-56)', () => {
  it('serializes concurrent submits to the same project across chats', async () => {
    const h = createHarness();
    const proj = h.reg();
    const results = await Promise.allSettled([
      h.bridge.submitPrompt({
        userId: 'u1',
        chatId: '111@lid',
        projectId: proj.id,
        prompt: 'Fix tests',
      }),
      h.bridge.submitPrompt({
        userId: 'u1',
        chatId: 'telegram:42',
        projectId: proj.id,
        prompt: 'Fix tests too',
      }),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(
      ConflictException,
    );
    expect(h.ide.sendPrompt).toHaveBeenCalledTimes(1);
  });
});
