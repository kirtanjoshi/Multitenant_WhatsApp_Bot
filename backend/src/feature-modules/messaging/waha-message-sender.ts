import { Inject, Injectable } from '@nestjs/common';
import { MessageSender } from '../automation/outbound/message-sender';
import { MESSAGING_ADAPTER, MessagingAdapter } from './messaging.types';

/** Binds the outbound queue's MessageSender to the current messaging adapter. */
@Injectable()
export class WahaMessageSender implements MessageSender {
  constructor(
    @Inject(MESSAGING_ADAPTER) private readonly adapter: MessagingAdapter,
  ) {}

  async sendText(to: string, text: string): Promise<void> {
    await this.adapter.sendText(to, text);
  }
}
