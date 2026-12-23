import { Inject, Injectable, Logger } from '@nestjs/common';
import { MessagingConfig } from './messaging.config';
import {
  DEDUP_STORE,
  DedupStore,
  INBOUND_HANDLER,
  InboundHandler,
  InboundMessage,
  LINK_COMMAND,
  SENDER_RESOLVER,
  SenderResolver,
} from './messaging.types';

/** Shared inbound pipeline: stale/dedup checks, sender resolution, routing to the handler. */
@Injectable()
export class InboundPipeline {
  private readonly logger = new Logger(InboundPipeline.name);

  constructor(
    @Inject(DEDUP_STORE) private readonly dedup: DedupStore,
    @Inject(SENDER_RESOLVER) private readonly senders: SenderResolver,
    @Inject(INBOUND_HANDLER) private readonly handler: InboundHandler,
  ) {}

  async process(message: InboundMessage): Promise<void> {
    const now = Date.now();
    if (now - message.timestamp > MessagingConfig.maxEventAgeMs) {
      this.logger.log(`skip ${message.providerMessageId}: stale`);
      return;
    }
    const key = `${message.provider}:${message.providerMessageId}`;
    if (!(await this.dedup.claim(key, MessagingConfig.dedupTtlSeconds))) {
      this.logger.log(`skip ${message.providerMessageId}: duplicate`);
      return;
    }
    const user = await this.senders.resolveUserBySender(message.senderId);
    if (!user) {
      // Onboarding: only an exact `link <CODE>` passes; the handler stays silent on failure.
      if (
        this.handler.handleLinkAttempt &&
        LINK_COMMAND.test(message.text.trim())
      ) {
        await this.handler.handleLinkAttempt(message);
        return;
      }
      // AT-01: unknown sender gets nothing, and nothing is stored. No message text in logs.
      this.logger.warn(
        `ignored message ${message.providerMessageId} from unknown sender`,
      );
      return;
    }
    await this.handler.handle(message, user);
  }
}
