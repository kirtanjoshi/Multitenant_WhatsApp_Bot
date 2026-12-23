import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import type { CallbackQuery, Update } from 'grammy/types';
import { InboundPipeline } from './inbound-pipeline';
import { InboundMessage } from './messaging.types';
import { TelegramBot, TELEGRAM_PREFIX } from './telegram-bot';
import { TelegramConfig } from './telegram.config';

const EXPIRED_TEXT = 'This button has expired. Send the command again.';

const BOT_COMMANDS = [
  { command: 'start', description: 'Show the command list' },
  { command: 'help', description: 'Show the command list' },
  { command: 'projects', description: 'List Antigravity projects' },
  { command: 'project', description: 'Select a project by name' },
  { command: 'chats', description: 'List IDE chats for the selected project' },
  { command: 'chat', description: 'Switch to a chat by number or title' },
  { command: 'new', description: 'Start a new chat with a prompt' },
  { command: 'status', description: 'Show link, job and approval status' },
  { command: 'stop', description: 'Stop the active job' },
  { command: 'allow', description: 'Allow a pending approval' },
  { command: 'reject', description: 'Reject a pending approval' },
];

/** Answers a callback query; isolated so tests can inject a stub. */
type AnswerCallback = (
  queryId: string,
  options?: { text?: string },
) => Promise<unknown>;

/** Owner-only Telegram channel via long polling; ids are namespaced with TELEGRAM_PREFIX. */
@Injectable()
export class TelegramPoller implements OnApplicationBootstrap {
  readonly provider = 'telegram';
  private readonly logger = new Logger(TelegramPoller.name);
  private answerCallback: AnswerCallback = async () => undefined;

  constructor(
    private readonly telegramBot: TelegramBot,
    private readonly pipeline: InboundPipeline,
  ) {}

  onApplicationBootstrap(): void {
    const bot = this.telegramBot.bot;
    if (!bot) return;

    this.answerCallback = (queryId, options) =>
      bot.api.answerCallbackQuery(queryId, options);
    bot.api.setMyCommands(BOT_COMMANDS).catch((err: unknown) => {
      this.logger.warn(
        `Could not set Telegram command menu: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    });

    bot.on('message:text', (ctx) => this.ingest(ctx.update));
    bot.on('callback_query:data', (ctx) =>
      this.handleCallback(ctx.callbackQuery),
    );
    bot.catch((err) => {
      this.logger.error(
        `Telegram error: ${err.error instanceof Error ? `${err.error.name}: ${err.error.message}` : 'unknown'}`,
      );
    });
    void bot
      .start({
        allowed_updates: ['message', 'callback_query'],
        onStart: () => this.logger.log('Telegram long polling started'),
      })
      .catch((err: unknown) => {
        this.logger.error(
          `Telegram long polling stopped: ${err instanceof Error ? err.message : 'unknown error'}`,
        );
      });
  }

  /** Pure parse: owner-only, private-chat, non-bot text messages only. */
  parseUpdate(update: Update): InboundMessage | null {
    const message = update.message;
    if (!message || typeof message.text !== 'string' || !message.text.trim()) {
      return null;
    }
    if (message.chat.type !== 'private') return null;
    const from = message.from;
    if (!from || from.is_bot) return null;
    if (String(from.id) !== TelegramConfig.ownerUserId) return null;
    if (message.chat.id !== from.id) return null;
    return {
      provider: this.provider,
      providerMessageId: String(update.update_id),
      chatId: TELEGRAM_PREFIX + message.chat.id,
      senderId: TELEGRAM_PREFIX + from.id,
      text: message.text,
      timestamp: message.date * 1000,
    };
  }

  /** Same owner checks as parseUpdate, then runs the button's stored command as a text message. */
  async handleCallback(query: CallbackQuery): Promise<void> {
    const chat = query.message?.chat;
    const from = query.from;
    const ownerOk =
      chat &&
      chat.type === 'private' &&
      !from.is_bot &&
      String(from.id) === TelegramConfig.ownerUserId &&
      chat.id === from.id;
    if (!ownerOk || !query.data) {
      await this.answer(query.id);
      return;
    }

    const command = this.telegramBot.buttons.resolveButton(
      query.data,
      String(chat.id),
    );
    if (!command) {
      await this.answer(query.id, { text: EXPIRED_TEXT });
      return;
    }

    await this.answer(query.id);
    await this.pipeline.process({
      provider: this.provider,
      providerMessageId: `cb:${query.id}`,
      chatId: TELEGRAM_PREFIX + chat.id,
      senderId: TELEGRAM_PREFIX + from.id,
      text: command,
      timestamp: Date.now(),
    });
  }

  private async ingest(update: Update): Promise<void> {
    const message = this.parseUpdate(update);
    if (!message) {
      this.logger.debug(`ignored Telegram update ${update.update_id}`);
      return;
    }
    await this.pipeline.process(message);
  }

  private async answer(
    queryId: string,
    options?: { text?: string },
  ): Promise<void> {
    try {
      await this.answerCallback(queryId, options);
    } catch (err) {
      // e.g. the query is too old to answer; keep processing the command regardless
      this.logger.debug(
        `answerCallbackQuery failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      );
    }
  }
}
