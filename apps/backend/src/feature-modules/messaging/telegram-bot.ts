import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Bot, GrammyError, HttpError } from 'grammy';
import type { InlineKeyboardMarkup } from 'grammy/types';
import { AmbiguousSendError } from '../automation/outbound/ambiguous-send.error';
import { ReplyButtons } from '../automation/outbound/message-sender';
import { TelegramButtonRegistry } from './telegram-button-registry';
import { TelegramConfig } from './telegram.config';

export const TELEGRAM_PREFIX = 'telegram:';

const OWNER_ID_PATTERN = /^\d+$/;
const PARSE_ERROR = "can't parse entities";

/** Owns the grammY Bot instance and the outbound (sendText) path; no dependency on the inbound pipeline. */
@Injectable()
export class TelegramBot implements OnModuleDestroy {
  private readonly logger = new Logger(TelegramBot.name);
  readonly bot: Bot | undefined;
  readonly buttons = new TelegramButtonRegistry();

  constructor() {
    const token = TelegramConfig.botToken;
    if (!token) {
      this.logger.log('Telegram disabled: TELEGRAM_BOT_TOKEN not set');
      return;
    }
    // Fail closed: never accept everyone when the owner id is missing or malformed.
    if (!OWNER_ID_PATTERN.test(TelegramConfig.ownerUserId)) {
      this.logger.error(
        "Telegram disabled: TELEGRAM_OWNER_USER_ID must be the owner's numeric Telegram user id",
      );
      return;
    }
    this.bot = new Bot(token);
  }

  async onModuleDestroy(): Promise<void> {
    await this.bot?.stop();
  }

  /** chatId is the raw numeric Telegram id (no TELEGRAM_PREFIX). */
  async sendText(
    chatId: string,
    text: string,
    buttons?: ReplyButtons,
  ): Promise<{ providerMessageId?: string }> {
    if (!this.bot) throw new Error('Telegram is not configured');

    const chunks = splitMessage(text, TelegramConfig.maxMessageLength);
    let lastMessageId: number | undefined;
    for (const [index, chunk] of chunks.entries()) {
      const isLast = index === chunks.length - 1;
      const keyboard = isLast ? this.toKeyboard(chatId, buttons) : undefined;
      try {
        lastMessageId = await this.sendChunk(chatId, chunk, keyboard);
      } catch (err) {
        // Network failure: unknown whether Telegram received it. A failure on a later chunk
        // means part of the message may already be delivered — never retry either case.
        if (err instanceof HttpError || index > 0) {
          throw new AmbiguousSendError();
        }
        throw err;
      }
    }
    return { providerMessageId: String(lastMessageId) };
  }

  // our WhatsApp-style bold/italic/code markup renders via Telegram's legacy Markdown mode
  private async sendChunk(
    chatId: string,
    chunk: string,
    reply_markup?: InlineKeyboardMarkup,
  ): Promise<number> {
    // legacy Markdown eats paired underscores (my_var_name), so such chunks go out plain
    if (chunk.includes('_')) {
      const sent = await this.bot!.api.sendMessage(chatId, chunk, {
        reply_markup,
      });
      return sent.message_id;
    }
    try {
      const sent = await this.bot!.api.sendMessage(chatId, chunk, {
        parse_mode: 'Markdown',
        reply_markup,
      });
      return sent.message_id;
    } catch (err) {
      // Telegram definitively rejected the formatting: safe to resend the same chunk plainly.
      if (err instanceof GrammyError && err.description.includes(PARSE_ERROR)) {
        const sent = await this.bot!.api.sendMessage(chatId, chunk, {
          reply_markup,
        });
        return sent.message_id;
      }
      throw err;
    }
  }

  private toKeyboard(
    rawChatId: string,
    buttons?: ReplyButtons,
  ): InlineKeyboardMarkup | undefined {
    if (!buttons?.length) return undefined;
    return {
      inline_keyboard: buttons.map((row) =>
        row.map((button) => ({
          text: button.text,
          callback_data: this.buttons.registerButton(rawChatId, button.command),
        })),
      ),
    };
  }
}

/** Splits on at most maxLength chars, preferring the last newline within the window. */
function splitMessage(text: string, maxLength: number): string[] {
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxLength) {
    const window = remaining.slice(0, maxLength);
    const splitAt = window.lastIndexOf('\n');
    const cut = splitAt > 0 ? splitAt : maxLength;
    chunks.push(remaining.slice(0, cut));
    remaining = remaining.slice(cut).replace(/^\n/, '');
  }
  chunks.push(remaining);
  return chunks;
}
