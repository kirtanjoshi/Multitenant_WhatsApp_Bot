import { IntegrationSummary } from './routing.types';

export type AntigravityCommand =
  | { kind: 'ag_projects' }
  | { kind: 'ag_project'; name: string }
  | { kind: 'ag_chats' }
  | { kind: 'ag_chat'; selector: string }
  | { kind: 'ag_new'; prompt: string }
  | { kind: 'ag_status' }
  | { kind: 'ag_stop' }
  | { kind: 'ag_allow'; code?: string }
  | { kind: 'ag_deny'; code?: string };

/** Deterministic commands, matched before any model call (PRD 02: no AI tokens for these). */
export type Command =
  | { kind: 'help' | 'status' | 'reset' | 'link' | 'integrations' }
  | { kind: 'use'; name: string }
  | AntigravityCommand
  | { kind: 'free' };

const EXACT: Record<string, Command> = {
  help: { kind: 'help' },
  status: { kind: 'status' },
  reset: { kind: 'reset' },
  'reset context': { kind: 'reset' },
  integrations: { kind: 'integrations' },
  'list integrations': { kind: 'integrations' },
};

export function isAntigravityCommand(
  command: Command,
): command is AntigravityCommand {
  return command.kind.startsWith('ag_');
}

function parseSlashCommand(
  trimmed: string,
  normalized: string,
): Command | null {
  if (normalized === '/start' || normalized === '/help')
    return { kind: 'help' };
  if (normalized === '/projects') return { kind: 'ag_projects' };
  if (normalized === '/project' || normalized.startsWith('/project ')) {
    return {
      kind: 'ag_project',
      name: trimmed.slice('/project'.length).trim(),
    };
  }
  if (normalized === '/chats') return { kind: 'ag_chats' };
  if (normalized === '/chat' || normalized.startsWith('/chat ')) {
    return { kind: 'ag_chat', selector: trimmed.slice('/chat'.length).trim() };
  }
  if (/^\/new(\s|$)/i.test(trimmed)) {
    return { kind: 'ag_new', prompt: trimmed.slice('/new'.length).trim() };
  }
  if (normalized === '/status') return { kind: 'ag_status' };
  if (normalized === '/stop') return { kind: 'ag_stop' };
  const allow = /^\/allow(?:\s+(\S+))?$/.exec(normalized);
  if (allow) return { kind: 'ag_allow', code: allow[1]?.toUpperCase() };
  // /reject is an alias of /deny (buttons use it for a friendlier label)
  const deny = /^\/(?:deny|reject)(?:\s+(\S+))?$/.exec(normalized);
  if (deny) return { kind: 'ag_deny', code: deny[1]?.toUpperCase() };
  return null;
}

export function parseCommand(text: string): Command {
  const trimmed = text.trim();
  const normalized = trimmed.replace(/\s+/g, ' ').toLowerCase();
  const slash = parseSlashCommand(trimmed, normalized);
  if (slash) return slash;
  if (EXACT[normalized]) return EXACT[normalized];
  if (normalized === 'link' || normalized.startsWith('link ')) {
    return { kind: 'link' };
  }
  const use = /^use (.{1,100})$/.exec(normalized);
  if (use) return { kind: 'use', name: use[1] };
  return { kind: 'free' };
}

export const Replies = {
  linked: 'This chat is now linked. Send "help" to see what I can do.',
  help: [
    'Commands:',
    '- help: this list',
    '- status: your link and integration status',
    '- integrations: list your active integrations',
    '- use <name>: choose the integration to talk to',
    '- reset: clear this conversation context',
    '- /projects, /project <name>: list or select an Antigravity project',
    '- /chats, /chat <selector>, /new <prompt>: manage IDE chats',
    '- /status, /stop, /allow [code], /deny [code] (or /reject): IDE control & approvals',
  ].join('\n'),
  alreadyLinked: 'This number is already linked to your account.',
  reset: 'Conversation context cleared.',
  notUnderstood: 'Sorry, I did not understand. Send "help" to see commands.',
  aiUnavailable:
    'I cannot interpret that right now. Send "help" to see commands.',
  noIntegrations: 'You have no active integrations yet.',
};

export const listNames = (integrations: IntegrationSummary[]) =>
  integrations.map((integration) => integration.friendlyName).join(', ');

export const integrationsReply = (integrations: IntegrationSummary[]) =>
  integrations.length
    ? `Your active integrations: ${listNames(integrations)}`
    : Replies.noIntegrations;

export const clarificationReply = (integrations: IntegrationSummary[]) =>
  `Which integration do you mean? Reply "use <name>" with one of: ${listNames(integrations)}`;

export const statusReply = (count: number, selected?: IntegrationSummary) =>
  `Linked. Active integrations: ${count}. Selected: ${selected?.friendlyName ?? 'none'}.`;

export const selectedReply = (integration: IntegrationSummary) =>
  `Now using ${integration.friendlyName}.`;

export const suggestionReply = (command: string) =>
  `Did you mean "${command}"? Send "${command}" to run it.`;

/**
 * The target integration for free text: the only one, or a still-active selection.
 * 'ambiguous' when the user has several and none is (validly) selected: ask, never guess.
 */
export function resolveTarget(
  integrations: IntegrationSummary[],
  selectedId: string | null | undefined,
): IntegrationSummary | null | 'ambiguous' {
  if (integrations.length === 0) return null;
  if (integrations.length === 1) return integrations[0];
  return integrations.find((i) => i.id === selectedId) ?? 'ambiguous';
}
