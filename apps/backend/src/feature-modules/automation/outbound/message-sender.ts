export const MESSAGE_SENDER = Symbol('MESSAGE_SENDER');

/** Bound by the messaging module. Returns the provider message id. */
export interface MessageSender {
  sendText(
    to: string,
    text: string,
    idempotencyKey: string,
  ): Promise<{ providerMessageId?: string } | void>;
}
