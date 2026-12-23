/** Read from env when first accessed so tests and production boots see the real environment. */
export const TelegramConfig = {
  get botToken(): string {
    return process.env.TELEGRAM_BOT_TOKEN ?? '';
  },
  /** Owner's numeric Telegram user id, as a string; only their private chat is accepted. */
  get ownerUserId(): string {
    return process.env.TELEGRAM_OWNER_USER_ID ?? '';
  },
  maxMessageLength: 4096,
};
