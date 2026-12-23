import { HttpException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../automation/audit/audit.service';
import { OutboundMessageService } from '../automation/outbound/outbound-message.service';
import { IdentityService } from '../identity/identity.service';
import { InboundMessage, LINK_COMMAND } from '../messaging/messaging.types';
import { ATTEMPT_LIMITER, AttemptLimiter } from './attempt-limiter';
import { Replies } from './commands';
import { correlationOf, platformOf, replyKey } from './routing.types';

/** Failed `link` attempts allowed per window; reaching a limit silently blocks further attempts. */
export const LINK_LIMITS = {
  perSender: { max: 5, windowSeconds: 60 * 60 },
  global: { max: 50, windowSeconds: 15 * 60 },
};
const GLOBAL_KEY = 'link:global';
const senderKey = (senderId: string) => `link:sender:${senderId}`;

/**
 * WhatsApp onboarding for unknown senders. Only success is answered; every failure is silent
 * (AT-01), rate-limited and audited without the code or the message text.
 */
@Injectable()
export class LinkFlowService {
  constructor(
    private readonly identity: IdentityService,
    private readonly outbound: OutboundMessageService,
    private readonly audit: AuditService,
    @Inject(ATTEMPT_LIMITER) private readonly limiter: AttemptLimiter,
  ) {}

  async handle(message: InboundMessage): Promise<void> {
    // re-checked here: nothing but an exact link command reaches IdentityService
    const code = LINK_COMMAND.exec(message.text.trim())?.[1];
    if (!code) return;
    if (await this.isLimited(message.senderId)) {
      await this.record(message, null, 'deny', 'rate_limited');
      return;
    }

    let userId: string;
    try {
      userId = (await this.identity.linkSender(message.senderId, code)).id;
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      await Promise.all([
        this.limiter.hit(
          senderKey(message.senderId),
          LINK_LIMITS.perSender.windowSeconds,
        ),
        this.limiter.hit(GLOBAL_KEY, LINK_LIMITS.global.windowSeconds),
      ]);
      await this.record(message, null, 'deny', 'invalid_code');
      return;
    }

    await this.record(message, userId, 'allow', 'linked');
    await this.outbound.enqueue({
      userId,
      recipientSenderId: message.chatId,
      text: Replies.linked,
      idempotencyKey: replyKey(message),
    });
  }

  // ponytail: check-then-hit is not atomic, so a burst can overshoot a limit by the burst size.
  // Acceptable: codes are 10 chars of a 31-symbol alphabet and single-use.
  private async isLimited(senderId: string): Promise<boolean> {
    const [bySender, total] = await Promise.all([
      this.limiter.count(senderKey(senderId)),
      this.limiter.count(GLOBAL_KEY),
    ]);
    return (
      bySender >= LINK_LIMITS.perSender.max || total >= LINK_LIMITS.global.max
    );
  }

  private async record(
    message: InboundMessage,
    userId: string | null,
    decision: 'allow' | 'deny',
    outcome: string,
  ): Promise<void> {
    await this.audit.record({
      userId,
      actor: `${platformOf(message.senderId)}_sender`,
      action: 'identity.link',
      target: 'whatsapp_identity',
      decision,
      outcome,
      correlationId: correlationOf(message),
    });
  }
}
