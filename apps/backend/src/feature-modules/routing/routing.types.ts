import { InboundMessage } from '../messaging/messaging.types';
import { TELEGRAM_PREFIX } from '../messaging/telegram-bot';

/** What the router needs from the integration registry: the user's active integrations only. */
export interface IntegrationSummary {
  id: string;
  friendlyName: string;
  type: string;
}

export interface IntegrationLookup {
  /** Must return only integrations owned by `userId` that are enabled. */
  listActiveForUser(userId: string): Promise<IntegrationSummary[]>;
}

export const INTEGRATION_LOOKUP = Symbol('INTEGRATION_LOOKUP');

/** Placeholder until the integration registry binds INTEGRATION_LOOKUP. */
export const noIntegrations: IntegrationLookup = {
  listActiveForUser: async () => [],
};

/** One reply per inbound message: replays of the same provider id reuse this key. */
export const replyKey = (message: InboundMessage) =>
  `reply:${message.provider}:${message.providerMessageId}`;

/** Audit correlation id (column is varchar(100)). */
export const correlationOf = (message: InboundMessage) =>
  message.providerMessageId.slice(0, 100);

export const platformOf = (chatOrSenderId: string): 'telegram' | 'whatsapp' =>
  chatOrSenderId.startsWith(TELEGRAM_PREFIX) ? 'telegram' : 'whatsapp';
