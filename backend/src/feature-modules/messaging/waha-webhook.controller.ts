import {
  Controller,
  HttpCode,
  Inject,
  Logger,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { ResponseTransformInterceptorIgnore } from '../../core/http/interceptors/response-transform.interceptor';
import { Public } from '../../utils/decorators/public.decorator';
import { MessagingConfig } from './messaging.config';
import {
  DEDUP_STORE,
  DedupStore,
  INBOUND_HANDLER,
  InboundHandler,
  LINK_COMMAND,
  MESSAGING_ADAPTER,
  MessagingAdapter,
  SENDER_RESOLVER,
  SenderResolver,
} from './messaging.types';

@Public()
@Controller('webhooks')
export class WahaWebhookController {
  private readonly logger = new Logger(WahaWebhookController.name);

  constructor(
    @Inject(MESSAGING_ADAPTER) private readonly adapter: MessagingAdapter,
    @Inject(DEDUP_STORE) private readonly dedup: DedupStore,
    @Inject(SENDER_RESOLVER) private readonly senders: SenderResolver,
    @Inject(INBOUND_HANDLER) private readonly handler: InboundHandler,
  ) {}

  @Post('waha')
  @HttpCode(200)
  @ResponseTransformInterceptorIgnore()
  async receive(@Req() req: RawBodyRequest<Request>): Promise<{ ok: true }> {
    const rawBody = req.rawBody;
    if (!rawBody || !this.adapter.verifySignature(rawBody, req.headers)) {
      throw new UnauthorizedException();
    }

    const now = Date.now();
    for (const message of this.adapter.parseWebhook(rawBody, req.headers)) {
      if (now - message.timestamp > MessagingConfig.maxEventAgeMs) {
        this.logger.log(`skip ${message.providerMessageId}: stale`);
        continue;
      }
      const key = `${message.provider}:${message.providerMessageId}`;
      if (!(await this.dedup.claim(key, MessagingConfig.dedupTtlSeconds))) {
        this.logger.log(`skip ${message.providerMessageId}: duplicate`);
        continue;
      }
      const user = await this.senders.resolveUserBySender(message.senderId);
      if (!user) {
        // Onboarding: only an exact `link <CODE>` passes; the handler stays silent on failure.
        if (
          this.handler.handleLinkAttempt &&
          LINK_COMMAND.test(message.text.trim())
        ) {
          await this.handler.handleLinkAttempt(message);
          continue;
        }
        // AT-01: unknown sender gets nothing, and nothing is stored. No message text in logs.
        this.logger.warn(
          `ignored message ${message.providerMessageId} from unknown sender`,
        );
        continue;
      }
      await this.handler.handle(message, user);
    }
    return { ok: true };
  }
}
