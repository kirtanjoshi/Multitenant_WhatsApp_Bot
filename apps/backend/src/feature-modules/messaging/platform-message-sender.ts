import { Inject, Injectable } from '@nestjs/common';
import {
  MessageSender,
  ReplyButtons,
} from '../automation/outbound/message-sender';
import { MESSAGING_ADAPTER, MessagingAdapter } from './messaging.types';
import { TELEGRAM_PREFIX, TelegramBot } from './telegram-bot';

/** Binds the outbound queue's MessageSender to WAHA or Telegram based on the recipient id prefix. */
@Injectable()
export class PlatformMessageSender implements MessageSender {
  constructor(
    @Inject(MESSAGING_ADAPTER) private readonly waha: MessagingAdapter,
    private readonly telegram: TelegramBot,
  ) {}

  async sendText(
    to: string,
    text: string,
    _idempotencyKey?: string,
    buttons?: ReplyButtons,
  ): Promise<{ providerMessageId?: string } | void> {
    if (to.startsWith(TELEGRAM_PREFIX)) {
      // WhatsApp never gets buttons: only Telegram's sendText accepts them.
      return this.telegram.sendText(
        to.slice(TELEGRAM_PREFIX.length),
        text,
        buttons,
      );
    }
    await this.waha.sendText(to, text);
  }
}
