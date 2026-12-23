import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZenithClient } from '../../../integrations/zenith/zenith.client';
import { FakeRepository } from '../../identity/fake-repository';
import { IdentityService } from '../../identity/identity.service';
import { InboundMessage } from '../../messaging/messaging.types';
import { InMemoryAttemptLimiter } from '../../routing/attempt-limiter';
import { parseCommand } from '../../routing/commands';
import { ConversationContextService } from '../../routing/conversation-context.service';
import { InboundRouter } from '../../routing/inbound-router.service';
import { IntentInterpreter } from '../../routing/intent-interpreter';
import { LinkFlowService } from '../../routing/link-flow.service';
import {
  createHarness,
  SAMPLE_WIN,
  WIN_PATH,
} from './antigravity-bridge.test-harness';
import { AntigravityCommandHandler } from './antigravity-command.handler';
import { AntigravityHooksController } from './antigravity-hooks.controller';

function createRouterHarness(h: ReturnType<typeof createHarness>) {
  const contexts = new ConversationContextService(
    new FakeRepository() as never,
  );
  const zenith = { transformText: jest.fn() };
  const f = new FakeRepository() as never;
  const link = new LinkFlowService(
    new IdentityService(f, f, f),
    h.outbound,
    h.audit,
    new InMemoryAttemptLimiter(),
  );
  const router = new InboundRouter(
    contexts,
    { listActiveForUser: async () => [] },
    new IntentInterpreter(zenith as unknown as ZenithClient),
    h.outbound,
    h.audit,
    link,
    new AntigravityCommandHandler(h.bridge),
  );
  let seq = 0;
  const msg = (text: string): InboundMessage => ({
    provider: 'waha',
    providerMessageId: `m-${++seq}`,
    chatId: '111@lid',
    senderId: '111@lid',
    text,
    timestamp: Date.now(),
  });
  return { router, contexts, zenith, msg };
}

describe('AntigravityBridgeService', () => {
  it('submits prompts, blocks concurrent jobs, binds hooks, and replies once on Stop', async () => {
    const h = createHarness();
    const proj = h.reg();
    const job = await h.send('Fix the failing tests', proj.id);
    expect(job.status).toBe('running');
    await expect(h.send('Second', proj.id)).rejects.toThrow(/\/stop/);

    const transcriptPath = path.join(os.homedir(), '.gemini', 't1', 't.jsonl');
    await h.bridge.handleHookEvent({
      hookEventName: 'PreInvocation',
      conversationId: 'conv-1',
      workspacePaths: [WIN_PATH],
      transcriptPath,
      lastUserInput: 'Fix the failing tests',
    });
    await h.bridge.handleHookEvent({
      hookEventName: 'Stop',
      conversationId: 'manual-99',
      workspacePaths: [WIN_PATH],
      lastUserInput: 'Manual chat',
    });
    await h.bridge.handleHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-1',
      fullyIdle: false,
    });
    expect(h.outboundRepo.rows).toHaveLength(0);

    await h.bridge.handleHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-1',
      fullyIdle: true,
    });
    await h.bridge.handleHookEvent({
      hookEventName: 'Stop',
      conversationId: 'conv-1',
      fullyIdle: true,
    });
    expect(h.outboundRepo.rows).toHaveLength(1);
    expect(h.outboundRepo.rows[0].text).toContain('All tests are passing.');
    expect(h.outboundRepo.rows[0].idempotencyKey).toBe(
      `ag-job-reply:${job.id}`,
    );
  });

  it('handles offline/ambiguous window errors and marks failed on send failure', async () => {
    const h = createHarness();
    const proj = h.reg();
    h.ide.resolveWindow.mockResolvedValueOnce({
      ok: false,
      reason: 'ide_offline',
      windows: [],
    });
    await expect(h.send('Hi', proj.id)).rejects.toThrow(
      ServiceUnavailableException,
    );
    h.ide.resolveWindow.mockResolvedValueOnce({
      ok: false,
      reason: 'ambiguous_window',
      windows: [SAMPLE_WIN, SAMPLE_WIN],
    });
    await expect(h.send('Hi', proj.id)).rejects.toThrow(ConflictException);
    h.ide.sendPrompt.mockResolvedValueOnce({
      ok: false,
      reason: 'Editor missing',
    });
    await expect(h.send('Hi', proj.id)).rejects.toThrow(BadRequestException);
    expect((await h.bridge.listJobsForUser('u1'))[0].status).toBe('failed');
  });

  it('skips read-only tools, redacts secrets, enforces ownership/single-use, and never auto-approves on timeout', async () => {
    const h = createHarness();
    const job = await h.send('Deploy', h.reg().id);
    expect(
      await h.bridge.handlePreToolUseWait({
        cwd: WIN_PATH,
        toolCall: { name: 'read_file', args: { Path: 'README.md' } },
      }),
    ).toEqual({});

    const waitPromise = h.bridge.handlePreToolUseWait({
      cwd: WIN_PATH,
      toolCall: {
        name: 'run_command',
        args: {
          CommandLine:
            'curl -H "Authorization: Bearer secret-tok-123" http://x',
        },
      },
    });
    await new Promise((r) => setTimeout(r, 20));
    const promptMsg = h.outboundRepo.rows[0].text;
    expect(promptMsg).toContain('Bearer [redacted]');
    expect(promptMsg).not.toContain('secret-tok-123');
    const code = /Ref:\s*(A[0-9A-F]{5})/.exec(promptMsg)![1];
    expect(job.status).toBe('awaiting_approval');

    await expect(
      h.bridge.resolveApproval('other', '111@lid', code, 'allow'),
    ).rejects.toThrow(NotFoundException);
    expect(
      (await h.bridge.resolveApproval('u1', '111@lid', code, 'allow')).code,
    ).toBe(code);
    await expect(waitPromise).resolves.toEqual({ decision: 'allow' });
    await expect(
      h.bridge.resolveApproval('u1', '111@lid', code, 'allow'),
    ).rejects.toThrow(ForbiddenException);

    const timedOut = await h.bridge.handlePreToolUseWait(
      {
        cwd: WIN_PATH,
        toolCall: { name: 'write_file', args: { Path: 'a.ts' } },
      },
      25,
    );
    expect(timedOut).toEqual({
      decision: 'ask',
      reason: 'Timed out waiting for remote approval; confirm in IDE.',
    });
    expect(job.status).toBe('running');
  });

  it('binds an approval to the chat that started its job (WHATSAPP-56)', async () => {
    const h = createHarness();
    const job = await h.send('Deploy', h.reg().id);

    const waitPromise = h.bridge.handlePreToolUseWait({
      cwd: WIN_PATH,
      toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } },
    });
    await new Promise((r) => setTimeout(r, 20));
    const promptMsg = h.outboundRepo.rows[0].text;
    const code = /Ref:\s*(A[0-9A-F]{5})/.exec(promptMsg)![1];

    expect(h.bridge.hasPendingApproval('u1', 'telegram:42')).toBe(false);
    expect(h.bridge.hasPendingApproval('u1', '111@lid')).toBe(true);

    await expect(
      h.bridge.resolveApproval('u1', 'telegram:42', code, 'allow'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      h.bridge.resolveApproval('u1', 'telegram:42', undefined, 'allow'),
    ).rejects.toThrow(NotFoundException);
    expect(h.ide.answerVisiblePrompt).not.toHaveBeenCalled();

    const otherChatStatus = await h.bridge.getStatus(
      'u1',
      undefined,
      'telegram:42',
    );
    expect(otherChatStatus.pendingApproval).toBeNull();
    const ownChatStatus = await h.bridge.getStatus('u1', undefined, '111@lid');
    expect(ownChatStatus.pendingApproval?.code).toBe(code);

    const resolved = await h.bridge.resolveApproval(
      'u1',
      '111@lid',
      code,
      'allow',
    );
    expect(resolved.code).toBe(code);
    await expect(waitPromise).resolves.toEqual({ decision: 'allow' });
    expect(job.status).toBe('running');

    const resolvedEvent = h.auditRepo.rows.find(
      (e) => e.action === 'bridge.approval.resolved',
    );
    expect(resolvedEvent?.actor).toBe('whatsapp_user');
  });
});

describe('AntigravityHooksController', () => {
  const prevSecret = process.env.ANTIGRAVITY_HOOK_SECRET;
  afterEach(() => {
    process.env.ANTIGRAVITY_HOOK_SECRET = prevSecret;
  });

  it('rejects non-loopback IPs and bad secrets, and returns raw hook JSON', async () => {
    const controller = new AntigravityHooksController(createHarness().bridge);
    process.env.ANTIGRAVITY_HOOK_SECRET = 'top-secret-123';
    const req = (ip: string, secret: string) =>
      ({
        ip,
        headers: { 'x-bridge-hook-secret': secret },
      }) as unknown as Request;
    await expect(
      controller.handleEvent(req('10.0.0.9', 'top-secret-123'), {}),
    ).rejects.toThrow(UnauthorizedException);
    await expect(
      controller.handleEvent(req('127.0.0.1', 'wrong'), {}),
    ).rejects.toThrow(UnauthorizedException);
    expect(
      await controller.handleApprovalWait(
        req('::ffff:127.0.0.1', 'top-secret-123'),
        { toolCall: { name: 'run_command' } },
      ),
    ).toEqual({});
  });
});

describe('Approval request buttons (WHATSAPP-55)', () => {
  it('enqueues Allow/Reject buttons containing the approval code', async () => {
    const h = createHarness();
    const proj = h.reg();
    await h.send('Deploy', proj.id);

    const waitPromise = h.bridge.handlePreToolUseWait({
      cwd: WIN_PATH,
      toolCall: { name: 'run_command', args: { CommandLine: 'echo hi' } },
    });
    await new Promise((r) => setTimeout(r, 20));
    const row = h.outboundRepo.rows[0];
    const code = /Ref:\s*(A[0-9A-F]{5})/.exec(row.text)![1];

    expect(row.buttons).toEqual([
      [
        { text: '✅ Allow', command: `/allow ${code}` },
        { text: '🛑 Reject', command: `/reject ${code}` },
      ],
    ]);
    await h.bridge.resolveApproval('u1', '111@lid', code, 'allow');
    await waitPromise;
  });
});

describe('InboundRouter + AntigravityCommandHandler', () => {
  it('routes slash commands and project-selected free text without calling Zenith', async () => {
    const h = createHarness();
    const proj = h.reg();
    const { router, contexts, zenith, msg } = createRouterHarness(h);

    expect(parseCommand('/new Fix bug')).toEqual({
      kind: 'ag_new',
      prompt: 'Fix bug',
    });
    const cmds = ['/projects', '/project bot', '/chats', 'Run tests', '/stop'];
    for (const cmd of cmds) await router.handle(msg(cmd), { id: 'u1' });
    expect(zenith.transformText).not.toHaveBeenCalled();
    expect(h.ide.sendPrompt).toHaveBeenCalledWith(SAMPLE_WIN, 'Run tests', {
      newChat: false,
    });
    const replies = h.outboundRepo.rows.map((r) => r.text);
    expect(replies[1]).toContain('Selected *bot*');
    expect(replies[3]).toContain('Sent to *bot*');
    expect(replies[4]).toContain('Cancelled job');
    expect((await contexts.find('u1', '111@lid'))?.selectedProjectId).toBe(
      proj.id,
    );
    // the /projects reply (WHATSAPP-55) carries a per-project /project <name> button
    expect(h.outboundRepo.rows[0].buttons).toEqual([
      [{ text: 'bot', command: '/project bot' }],
    ]);
  });

  it('binds UUID hooks after /chat <title> selection and delivers Stop reply', async () => {
    const h = createHarness();
    h.reg();
    const { router, contexts, msg } = createRouterHarness(h);
    for (const cmd of ['/project bot', '/chat Fix tests', 'Continue work']) {
      await router.handle(msg(cmd), { id: 'u1' });
    }
    expect((await contexts.find('u1', '111@lid'))?.selectedConversationId).toBe(
      'Fix tests',
    );
    const hookConvId = '550e8400-e29b-41d4-a716-446655440000';
    await h.bridge.handleHookEvent({
      hookEventName: 'PreInvocation',
      conversationId: hookConvId,
      workspacePaths: [WIN_PATH],
      lastUserInput: 'Continue work',
    });
    await h.bridge.handleHookEvent({
      hookEventName: 'Stop',
      conversationId: hookConvId,
      fullyIdle: true,
    });
    const lastReply = h.outboundRepo.rows[h.outboundRepo.rows.length - 1].text;
    expect(lastReply).toContain('All tests are passing.');
    expect((await h.bridge.listJobsForUser('u1'))[0].status).toBe('completed');
  });
});
