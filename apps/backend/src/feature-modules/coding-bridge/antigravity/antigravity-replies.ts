import { ReplyButtons } from '../../automation/outbound/message-sender';
import { BridgeApproval } from '../entities/bridge-approval.entity';
import { BridgeJob } from '../entities/bridge-job.entity';
import { ProjectWindowStatus } from './antigravity-bridge.helpers';
import { IdeConversationSummary, IdeStatus } from './antigravity.types';

const MAX_LIST_ROWS = 20;
const MAX_CHAT_TITLE_LEN = 40;

/** The "Projects:" reply body (text only; see projectButtons for the matching buttons). */
export function projectsListReply(
  items: ProjectWindowStatus[],
  selectedProjectId: string | null,
): string {
  const lines = items.map((item) => {
    const state = item.online ? '🟢 online' : '⚪ offline';
    const selected = item.project.id === selectedProjectId ? ' [selected]' : '';
    const jobTag = item.activeJob ? ` (${item.activeJob.status})` : '';
    return `- *${item.project.name}* (${state})${selected}${jobTag}`;
  });
  return `Projects:\n${lines.join('\n')}\n\nUse /project <name> to select one.`;
}

/** The "/status" reply body (text only; see statusButtons for the matching buttons). */
export function statusReplyText(s: {
  project: { name: string } | null;
  activeJob: BridgeJob | null;
  pendingApproval: BridgeApproval | null;
  ide: IdeStatus | null;
}): string {
  const parts: string[] = [
    `Project: *${s.project?.name ?? 'none'}*`,
    s.ide
      ? `IDE: ${s.ide.online ? 'online' : 'offline'}${s.ide.isGenerating ? ' (generating)' : ''}${s.ide.backgroundStatus ? ` — ${s.ide.backgroundStatus}` : ''}`
      : 'IDE: offline / no window matched',
  ];
  if (s.activeJob) {
    parts.push(
      `Active job: *${s.activeJob.id.slice(0, 8)}* (${s.activeJob.status})`,
    );
  }
  if (s.pendingApproval) {
    parts.push(
      `Pending approval *${s.pendingApproval.code}* (${s.pendingApproval.toolName}): /allow ${s.pendingApproval.code} or /deny ${s.pendingApproval.code}`,
    );
  }
  if (s.ide && s.ide.pendingPrompts.length > 0) {
    parts.push(
      `IDE prompt open (${s.ide.pendingPrompts.length}): reply /allow or /deny`,
    );
  }
  return parts.join('\n');
}

/** One row per project (capped), name plus a checkmark when selected. */
export function projectButtons(
  items: ProjectWindowStatus[],
  selectedProjectId: string | null,
): ReplyButtons {
  return items.slice(0, MAX_LIST_ROWS).map((item) => [
    {
      text:
        item.project.id === selectedProjectId
          ? `${item.project.name} ✓`
          : item.project.name,
      command: `/project ${item.project.name}`,
    },
  ]);
}

export const afterProjectSelectedButtons: ReplyButtons = [
  [
    { text: 'Chats', command: '/chats' },
    { text: 'Status', command: '/status' },
  ],
];

/** One row per chat (capped), title truncated for the button label only. */
export function chatButtons(chats: IdeConversationSummary[]): ReplyButtons {
  const rows: ReplyButtons = chats.slice(0, MAX_LIST_ROWS).map((c) => [
    {
      text: c.title.slice(0, MAX_CHAT_TITLE_LEN),
      command: `/chat ${c.title}`,
    },
  ]);
  rows.push([{ text: '➕ New chat', command: '/new' }]);
  return rows;
}

export const afterPromptSubmittedButtons: ReplyButtons = [
  [
    { text: 'Status', command: '/status' },
    { text: 'Stop', command: '/stop' },
  ],
];

/** Status buttons: allow/reject the pending approval, and/or stop the active job. */
export function statusButtons(
  pendingApproval: BridgeApproval | null,
  activeJob: BridgeJob | null,
): ReplyButtons | undefined {
  const rows: ReplyButtons = [];
  if (pendingApproval) {
    rows.push([
      { text: '✅ Allow', command: `/allow ${pendingApproval.code}` },
      { text: '🛑 Reject', command: `/reject ${pendingApproval.code}` },
    ]);
  }
  if (activeJob) {
    rows.push([{ text: '🛑 Stop', command: '/stop' }]);
  }
  return rows.length ? rows : undefined;
}
