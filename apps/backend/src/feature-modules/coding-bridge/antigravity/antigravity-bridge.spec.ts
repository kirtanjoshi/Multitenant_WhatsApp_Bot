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
import { JobHandlerRegistry, JobQueue } from '../../../common/queue/job-queue';
import { ZenithClient } from '../../../integrations/zenith/zenith.client';
import { AuditEvent } from '../../automation/audit/audit-event.entity';
import { AuditService } from '../../automation/audit/audit.service';
import { OutboundMessage } from '../../automation/outbound/outbound-message.entity';
import { OutboundMessageService } from '../../automation/outbound/outbound-message.service';
import { fakeRepository } from '../../automation/testing/fake-repository';
import { FakeRepository } from '../../identity/fake-repository';
import { IdentityService } from '../../identity/identity.service';
import { InboundMessage } from '../../messaging/messaging.types';
import { InMemoryAttemptLimiter } from '../../routing/attempt-limiter';
import { parseCommand } from '../../routing/commands';
import { ConversationContextService } from '../../routing/conversation-context.service';
import { InboundRouter } from '../../routing/inbound-router.service';
import { IntentInterpreter } from '../../routing/intent-interpreter';
import { LinkFlowService } from '../../routing/link-flow.service';
import { ProjectRegistryService } from '../project-registry.service';
import { AntigravityBridgeService } from './antigravity-bridge.service';
import { AntigravityCommandHandler } from './antigravity-command.handler';
import { AntigravityHooksController } from './antigravity-hooks.controller';
import { AntigravityIdeAdapter } from './antigravity-ide.adapter';
import { AntigravityWindow } from './antigravity.types';
import { CdpClient, normalizePathForMatch, uriToLocalPath } from './cdp-client';

const WIN_PATH = path.resolve('/workspace/whatsapp-bot');
const SAMPLE_WIN: AntigravityWindow = {
  id: 'w1',
  port: 9222,
  wsUrl: 'ws://127.0.0.1:9222/devtools/page/w1',
  pageUrl: 'http://localhost/?extensionView=true',
  title: 'Whatsapp Bot',
  workspacePath: WIN_PATH,
  isExtensionView: true,
};

function createHarness() {
  const projects = new ProjectRegistryService();
  const outboundRepo = fakeRepository<OutboundMessage>('idempotencyKey');
  const queue = { add: jest.fn(async () => undefined) } as unknown as JobQueue;
  const outbound = new OutboundMessageService(
    outboundRepo,
    queue,
    new JobHandlerRegistry(),
    { sendText: jest.fn() },
  );
  const audit = new AuditService(fakeRepository<AuditEvent>());
  const ide = {
    listWindows: jest.fn(async () => [SAMPLE_WIN]),
    resolveWindow: jest.fn(async () => ({
      ok: true as const,
      window: SAMPLE_WIN,
    })),
    sendPrompt: jest.fn(async () => ({ ok: true })),
    listConversations: jest.fn(async () => [
      { index: 1, title: 'Fix tests', active: true },
    ]),
    switchConversation: jest.fn(async () => ({ ok: true, title: 'Fix tests' })),
    getStatus: jest.fn(async () => ({
      online: true,
      windowTitle: 'Whatsapp Bot',
      isGenerating: false,
      hasActiveBackgroundTasks: false,
      backgroundStatus: null,
      pendingPrompts: [],
    })),
    stopGeneration: jest.fn(async () => ({
      ok: true,
      outcome: 'stopped' as const,
    })),
    answerVisiblePrompt: jest.fn(async () => ({
      ok: true,
      clickedText: 'Allow once',
    })),
    readLatestReply: jest.fn(async () => 'All tests are passing.'),
  } as unknown as jest.Mocked<AntigravityIdeAdapter>;
  const bridge = new AntigravityBridgeService(projects, ide, outbound, audit);
  const reg = () =>
    projects.register({ userId: 'u1', name: 'bot', rootPath: WIN_PATH });
  const send = (prompt: string, projectId: string) =>
    bridge.submitPrompt({ userId: 'u1', chatId: '111@lid', projectId, prompt });
  return { bridge, projects, ide, outbound, outboundRepo, audit, reg, send };
}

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

describe('CdpClient & path helpers', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('decodes Windows and POSIX file URIs and normalizes paths', () => {
    expect(uriToLocalPath('file:///e%3A/Coding/NextInTech/Bot')).toBe(
      'e:\\Coding\\NextInTech\\Bot',
    );
    expect(uriToLocalPath('file:///workspace/bot')).toBe('/workspace/bot');
    expect(uriToLocalPath('https://example.com')).toBeNull();
    expect(normalizePathForMatch('E:\\Coding\\Bot\\')).toBe('e:/coding/bot');
  });

  it('discovers OOPIF extensionView windows, skips non-app targets, and resolves projects', async () => {
    const t = (
      id: string,
      type: string,
      url: string,
      title = 'Antigravity',
    ) => ({
      id,
      type,
      title,
      url,
      webSocketDebuggerUrl: `ws://127.0.0.1:9222/devtools/page/${id}`,
    });
    const extUrl =
      'http://localhost/chat?extensionView=true&workspaceUri=file%3A%2F%2F%2Fe%253A%2FCoding%2FNextInTech%2FBot';
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => [
        t('sw', 'service_worker', 'http://localhost/sw.js'),
        t('wb', 'page', 'vscode-file://vscode-app/workbench.html', 'Bot - AG'),
        t('ext', 'page', extUrl),
      ],
    })) as unknown as typeof fetch;
    const cdp = new CdpClient();
    const windows = await cdp.discoverWindows([9222]);
    expect(windows).toHaveLength(1);
    expect(windows[0].id).toBe('ext');
    expect(windows[0].workspacePath).toBe('e:\\Coding\\NextInTech\\Bot');
    expect(
      (await cdp.resolveWindowForProject('E:\\Coding\\NextInTech\\Bot', [9222]))
        .ok,
    ).toBe(true);
    expect(
      await cdp.resolveWindowForProject('E:\\Other\\Repo', [9222]),
    ).toEqual({ ok: false, reason: 'window_not_found', windows });
  });

  it('reports ide_offline when no CDP ports respond', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(
      await new CdpClient().resolveWindowForProject('/workspace/bot', [9222]),
    ).toEqual({ ok: false, reason: 'ide_offline', windows: [] });
  });
});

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
      h.bridge.resolveApproval('other', code, 'allow'),
    ).rejects.toThrow(NotFoundException);
    expect((await h.bridge.resolveApproval('u1', code, 'allow')).code).toBe(
      code,
    );
    await expect(waitPromise).resolves.toEqual({ decision: 'allow' });
    await expect(h.bridge.resolveApproval('u1', code, 'allow')).rejects.toThrow(
      ForbiddenException,
    );

    const timedOut = await h.bridge.handlePreToolUseWait(
      {
        cwd: WIN_PATH,
        toolCall: { name: 'write_file', args: { Path: 'a.ts' } },
      },
      25,
    );
    expect(timedOut).toEqual({
      decision: 'ask',
      reason: 'Timed out waiting for WhatsApp approval; confirm in IDE.',
    });
    expect(job.status).toBe('running');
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
