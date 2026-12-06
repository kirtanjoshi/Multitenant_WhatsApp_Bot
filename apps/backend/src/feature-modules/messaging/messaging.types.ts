export interface InboundMessage {
  provider: string;
  /** Provider-unique id, the dedup key (WAHA: `{fromMe}_{chatId}_{msgId}`). */
  providerMessageId: string;
  chatId: string;
  senderId: string;
  text: string;
  /** Epoch ms of the event. */
  timestamp: number;
}

export type WebhookHeaders = Record<string, string | string[] | undefined>;

/** Provider-neutral messaging channel (WAHA today). */
export interface MessagingAdapter {
  readonly provider: string;
  verifySignature(rawBody: Buffer, headers: WebhookHeaders): boolean;
  /** Returns only direct, inbound, text messages; everything else is dropped. */
  parseWebhook(rawBody: Buffer, headers: WebhookHeaders): InboundMessage[];
  sendText(
    chatId: string,
    text: string,
    replyToMessageId?: string,
  ): Promise<void>;
  markRead(chatId: string): Promise<void>;
  health(): Promise<boolean>;
}

/** Atomic "first time I see this key" check. */
export interface DedupStore {
  /** True when the key was new (and is now remembered for `ttlSeconds`). */
  claim(key: string, ttlSeconds: number): Promise<boolean>;
}

/** Bound by the identity module: sender (phone or LID) -> user, or null if unknown. */
export interface SenderResolver {
  resolveUserBySender(senderId: string): Promise<{ id: string } | null>;
}

/** The only text an unknown sender may send that is not dropped: `link <CODE>` (trimmed, case-insensitive). */
export const LINK_COMMAND = /^link ([A-Z0-9]{10})$/i;

export interface InboundHandler {
  handle(message: InboundMessage, user: { id: string }): Promise<void>;
  /** Unknown sender whose text matched LINK_COMMAND; must stay silent on failure. */
  handleLinkAttempt?(message: InboundMessage): Promise<void>;
}

export const MESSAGING_ADAPTER = Symbol('MESSAGING_ADAPTER');
export const DEDUP_STORE = Symbol('DEDUP_STORE');
export const SENDER_RESOLVER = Symbol('SENDER_RESOLVER');
export const INBOUND_HANDLER = Symbol('INBOUND_HANDLER');
