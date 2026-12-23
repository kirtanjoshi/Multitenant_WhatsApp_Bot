export const MESSAGE_SENDER = Symbol('MESSAGE_SENDER');

/** A tappable button that runs the exact text command it stores, e.g. "/project bot". */
export interface ReplyButton {
  text: string;
  command: string;
}

/** Rows of buttons, top to bottom. Ignored by platforms (WAHA) that don't support them. */
export type ReplyButtons = ReplyButton[][];

/** Bound by the messaging module. Returns the provider message id. */
export interface MessageSender {
  sendText(
    to: string,
    text: string,
    idempotencyKey: string,
    buttons?: ReplyButtons,
  ): Promise<{ providerMessageId?: string } | void>;
}
