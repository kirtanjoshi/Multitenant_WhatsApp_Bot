import {
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { BridgeApproval } from '../entities/bridge-approval.entity';
import { BridgeJob } from '../entities/bridge-job.entity';
import { RegisteredProject } from '../project-registry.service';
import { AntigravityIdeAdapter } from './antigravity-ide.adapter';
import {
  AntigravityWindow,
  BridgeJobStatus,
  HookCommonPayload,
  HookDecisionResponse,
} from './antigravity.types';
import { normalizePathForMatch } from './cdp-client';

export const APPROVAL_WAIT_TTL_MS = 110_000;

const READ_ONLY_TOOLS = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'view_code_item',
  'list_dir',
  'grep_search',
  'find_by_name',
  'search_web',
  'read_url_content',
  'view_content_chunk',
  'command_status',
  'read_terminal',
  'list_resources',
  'read_resource',
]);

const PREVIEW_KEYS = [
  'CommandLine',
  'command',
  'cmd',
  'TargetFile',
  'AbsolutePath',
  'Path',
  'path',
  'filePath',
  'file',
  'Url',
  'url',
];

export interface SubmitPromptInput {
  userId: string;
  chatId: string;
  projectId: string;
  prompt: string;
  newChat?: boolean;
  inboundMessageId?: string;
  correlationId?: string;
  conversationId?: string | null;
}

export interface ProjectWindowStatus {
  project: RegisteredProject;
  window: AntigravityWindow | null;
  online: boolean;
  activeJob: BridgeJob | null;
}

export interface ApprovalResolutionResult {
  ok: true;
  mode: 'hook' | 'ide_prompt';
  decision: 'allow' | 'deny';
  code?: string;
  toolName?: string;
  clickedText?: string;
}

export interface WaitingApproval {
  resolve: (res: HookDecisionResponse) => void;
  timer: ReturnType<typeof setTimeout>;
  approval: BridgeApproval;
  jobId: string;
}

export function isActiveJobStatus(status: BridgeJobStatus): boolean {
  return status === 'running' || status === 'awaiting_approval';
}

export function isReadOnlyTool(toolName: string): boolean {
  return READ_ONLY_TOOLS.has(toolName.trim().toLowerCase());
}

export function generateApprovalCode(
  existing: Set<string> | Map<string, unknown>,
): string {
  let code = '';
  do {
    code = `A${randomBytes(3).toString('hex').toUpperCase().slice(0, 5)}`;
  } while (existing.has(code));
  return code;
}

export function formatToolPreview(
  toolName: string,
  args?: Record<string, unknown>,
): string {
  let raw = toolName;
  if (args) {
    const first = PREVIEW_KEYS.map((k) => args[k]).find(
      (v): v is string => typeof v === 'string' && v.trim().length > 0,
    );
    if (first) {
      raw = first.trim();
    } else {
      try {
        raw = JSON.stringify(args);
      } catch {
        raw = toolName;
      }
    }
  }
  const masked = raw
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [redacted]')
    .replace(
      /\b(sk-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{15,}|ghp_[A-Za-z0-9]{15,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
      '[redacted]',
    )
    .replace(
      /((?:password|passwd|token|secret|api_?key)\s*[=:]\s*)([^\s'"]+)/gi,
      '$1[redacted]',
    );
  return masked.length > 240 ? `${masked.slice(0, 237)}...` : masked;
}

function normText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function matchHookJob(
  jobs: Iterable<BridgeJob>,
  payload: HookCommonPayload,
  requirePromptMatch: boolean,
): BridgeJob | undefined {
  const active = [...jobs].filter((j) => isActiveJobStatus(j.status));
  if (payload.conversationId) {
    const byConv = active.find(
      (j) => j.conversationId === payload.conversationId,
    );
    if (byConv) return byConv;
  }
  const paths = [
    ...(payload.workspacePaths ?? []),
    ...(payload.cwd ? [payload.cwd] : []),
  ].map(normalizePathForMatch);
  if (paths.length === 0) return undefined;

  return active.find((job) => {
    if (job.conversationId) return false;
    const jobDir = normalizePathForMatch(job.workingDir);
    if (!paths.some((p) => p === jobDir || p.startsWith(`${jobDir}/`))) {
      return false;
    }
    if (!requirePromptMatch || !payload.lastUserInput?.trim()) return true;
    const input = normText(payload.lastUserInput);
    const prompt = normText(job.prompt);
    return (
      input.startsWith(prompt.slice(0, 60)) ||
      prompt.startsWith(input.slice(0, 60))
    );
  });
}

export function matchWindowForProject(
  project: RegisteredProject,
  windows: AntigravityWindow[],
): AntigravityWindow | null {
  const root = normalizePathForMatch(project.rootPath);
  const exact = windows.filter(
    (w) => w.workspacePath && normalizePathForMatch(w.workspacePath) === root,
  );
  if (exact.length === 1) return exact[0];
  const folder = root.split('/').filter(Boolean).pop() ?? '';
  const byTitle = folder
    ? windows.filter((w) => w.title.toLowerCase().includes(folder))
    : [];
  return byTitle.length === 1 ? byTitle[0] : null;
}

export function formatMarkdownForWhatsApp(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .replace(/\[([^\]]+)\]\(file:\/\/[^)]+\)/gi, '$1')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, (_m, label, url) =>
      String(label).includes(String(url)) ? String(label) : `${label} (${url})`,
    )
    .replace(/^\s*#{1,6}\s+(.+?)\s*#*$/gm, '*$1*')
    .replace(/\*\*([^*]+)\*\*/g, '*$1*')
    .replace(/__([^_]+)__/g, '*$1*')
    .replace(/^(\s*)[-*]\s+/gm, '$1• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function formatStopReplyText(
  projectName: string,
  status: BridgeJobStatus,
  reply: string | null,
  error: string | null,
): string {
  const icon =
    status === 'completed' ? '✅' : status === 'cancelled' ? '🛑' : '❌';
  const rawBody =
    reply?.trim() ||
    error ||
    (status === 'cancelled' ? 'Stopped.' : 'Finished.');
  const body = formatMarkdownForWhatsApp(rawBody);
  const full = `${icon} *${projectName}*\n\n${body}`;
  return full.length > 3500 ? `${full.slice(0, 3499)}…` : full;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createRunningBridgeJob(
  input: SubmitPromptInput,
  project: RegisteredProject,
  workingDir: string,
  prompt: string,
): BridgeJob {
  const initialConvId =
    !input.newChat && input.conversationId && UUID_RE.test(input.conversationId)
      ? input.conversationId
      : null;
  return Object.assign(new BridgeJob(), {
    id: randomUUID(),
    userId: input.userId,
    projectId: project.id,
    projectName: project.name,
    workingDir,
    runner: project.runner,
    replyChatId: input.chatId,
    conversationId: initialConvId,
    inboundMessageId: input.inboundMessageId ?? null,
    prompt,
    status: 'running' as BridgeJobStatus,
    summary: null,
    error: null,
    createdAt: new Date(),
    startedAt: new Date(),
    finishedAt: null,
  });
}

export function findActiveUserJob(
  jobs: Iterable<BridgeJob>,
  userId: string,
  projectId?: string,
  conversationId?: string | null,
): BridgeJob | undefined {
  for (const job of jobs) {
    if (job.userId !== userId || !isActiveJobStatus(job.status)) continue;
    if (!projectId || job.projectId === projectId) return job;
    if (conversationId && job.conversationId === conversationId) return job;
  }
  return undefined;
}

/** An approval belongs to the chat that started its job; a missing job or chat never matches. */
export function approvalBelongsToChat(
  jobs: Map<string, BridgeJob>,
  chatId: string,
): (approval: { jobId: string }) => boolean {
  return (approval) => jobs.get(approval.jobId)?.replyChatId === chatId;
}

export async function requireIdeWindow(
  ide: AntigravityIdeAdapter,
  projectName: string,
  workingDir: string,
): Promise<AntigravityWindow> {
  const res = await ide.resolveWindow(workingDir);
  if (res.ok) return res.window;
  if (res.reason === 'ide_offline') {
    throw new ServiceUnavailableException(
      'Antigravity IDE is offline. Start Antigravity with CDP remote debugging enabled.',
    );
  }
  if (res.reason === 'ambiguous_window') {
    throw new ConflictException(
      `Multiple Antigravity IDE windows match "${projectName}". Close duplicate windows and retry.`,
    );
  }
  throw new NotFoundException(
    `No open Antigravity IDE window found for "${projectName}" (${workingDir}).`,
  );
}

export async function tryResolveIdeWindow(
  ide: AntigravityIdeAdapter,
  workingDir?: string,
): Promise<AntigravityWindow | undefined> {
  if (!workingDir) return undefined;
  try {
    const res = await ide.resolveWindow(workingDir);
    return res.ok ? res.window : undefined;
  } catch {
    return undefined;
  }
}

export function resolveStopOutcome(
  terminationReason?: string,
  error?: string,
): BridgeJobStatus {
  const term = (terminationReason ?? '').toUpperCase();
  if (term === 'USER_CANCELED' || term === 'USER_CANCELLED') return 'cancelled';
  if (term === 'ERROR' || error) return 'failed';
  return 'completed';
}

export async function stopIdeGeneration(
  ide: AntigravityIdeAdapter,
  workingDir?: string,
): Promise<{
  ideOutcome: 'stopped' | 'not_running' | 'failed' | 'offline';
  reason?: string;
}> {
  const win = await tryResolveIdeWindow(ide, workingDir);
  if (!win) return { ideOutcome: 'offline' };
  try {
    const res = await ide.stopGeneration(win);
    return { ideOutcome: res.outcome, reason: res.reason };
  } catch (err) {
    return {
      ideOutcome: 'failed',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}
