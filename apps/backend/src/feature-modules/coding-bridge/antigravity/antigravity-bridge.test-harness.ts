import * as path from 'node:path';
import { JobHandlerRegistry, JobQueue } from '../../../common/queue/job-queue';
import { AuditEvent } from '../../automation/audit/audit-event.entity';
import { AuditService } from '../../automation/audit/audit.service';
import { OutboundMessage } from '../../automation/outbound/outbound-message.entity';
import { OutboundMessageService } from '../../automation/outbound/outbound-message.service';
import { fakeRepository } from '../../automation/testing/fake-repository';
import { ProjectRegistryService } from '../project-registry.service';
import { AntigravityBridgeService } from './antigravity-bridge.service';
import { AntigravityIdeAdapter } from './antigravity-ide.adapter';
import { AntigravityWindow } from './antigravity.types';

export const WIN_PATH = path.resolve('/workspace/whatsapp-bot');
export const SAMPLE_WIN: AntigravityWindow = {
  id: 'w1',
  port: 9222,
  wsUrl: 'ws://127.0.0.1:9222/devtools/page/w1',
  pageUrl: 'http://localhost/?extensionView=true',
  title: 'Whatsapp Bot',
  workspacePath: WIN_PATH,
  isExtensionView: true,
};

/** Shared test harness for AntigravityBridgeService specs. Not a spec file itself. */
export function createHarness() {
  const projects = new ProjectRegistryService();
  const outboundRepo = fakeRepository<OutboundMessage>('idempotencyKey');
  const queue = { add: jest.fn(async () => undefined) } as unknown as JobQueue;
  const outbound = new OutboundMessageService(
    outboundRepo,
    queue,
    new JobHandlerRegistry(),
    { sendText: jest.fn() },
  );
  const auditRepo = fakeRepository<AuditEvent>();
  const audit = new AuditService(auditRepo);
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
  return {
    bridge,
    projects,
    ide,
    outbound,
    outboundRepo,
    audit,
    auditRepo,
    reg,
    send,
  };
}
