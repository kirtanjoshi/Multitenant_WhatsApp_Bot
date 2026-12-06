import { IntegrationSummary } from './routing.types';

/** Deterministic commands, matched before any model call (PRD 02: no AI tokens for these). */
export type Command =
  | { kind: 'help' | 'status' | 'reset' | 'link' | 'integrations' }
  | { kind: 'use'; name: string }
  | { kind: 'free' };

const EXACT: Record<string, Command> = {
  help: { kind: 'help' },
  status: { kind: 'status' },
  reset: { kind: 'reset' },
  'reset context': { kind: 'reset' },
  integrations: { kind: 'integrations' },
  'list integrations': { kind: 'integrations' },
};

export function parseCommand(text: string): Command {
  const normalized = text.trim().replace(/\s+/g, ' ').toLowerCase();
  if (EXACT[normalized]) return EXACT[normalized];
  if (normalized === 'link' || normalized.startsWith('link ')) {
    return { kind: 'link' };
  }
  const use = /^use (.{1,100})$/.exec(normalized);
  if (use) return { kind: 'use', name: use[1] };
  return { kind: 'free' };
}

export const Replies = {
  linked:
    'Your WhatsApp number is now linked. Send "help" to see what I can do.',
  help: [
    'Commands:',
    '- help: this list',
    '- status: your link and integration status',
    '- integrations: list your active integrations',
    '- use <name>: choose the integration to talk to',
    '- reset: clear this conversation context',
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
