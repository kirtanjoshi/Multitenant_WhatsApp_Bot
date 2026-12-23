import { randomBytes } from 'node:crypto';

interface ButtonEntry {
  chatId: string;
  command: string;
  expiresAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRIES = 1000;

// ponytail: tokens are in-memory only, so buttons expire on restart; persist them if that matters.
export class TelegramButtonRegistry {
  private readonly tokens = new Map<string, ButtonEntry>();

  /** rawChatId is the raw numeric Telegram chat id (no TELEGRAM_PREFIX). */
  registerButton(rawChatId: string, command: string): string {
    this.prune();
    if (this.tokens.size >= MAX_ENTRIES) {
      const oldest = this.tokens.keys().next().value;
      if (oldest !== undefined) this.tokens.delete(oldest);
    }
    const token = randomBytes(9).toString('base64url');
    this.tokens.set(token, {
      chatId: rawChatId,
      command,
      expiresAt: Date.now() + TTL_MS,
    });
    return token;
  }

  /** Null for an unknown, expired, or other-chat token; never throws. */
  resolveButton(token: string, rawChatId: string): string | null {
    const entry = this.tokens.get(token);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.tokens.delete(token);
      return null;
    }
    if (entry.chatId !== rawChatId) return null;
    return entry.command;
  }

  private prune(): void {
    const now = Date.now();
    for (const [token, entry] of this.tokens) {
      if (entry.expiresAt <= now) this.tokens.delete(token);
    }
  }
}
