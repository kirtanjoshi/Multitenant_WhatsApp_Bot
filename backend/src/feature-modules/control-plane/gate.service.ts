import { HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { AuditService } from '../automation/audit/audit.service';
import { IdentityService } from '../identity/identity.service';
import { MessagingConfig } from '../messaging/messaging.config';
import {
  DEDUP_STORE,
  DedupStore,
  InboundMessage,
  LINK_COMMAND,
  MESSAGING_ADAPTER,
  MessagingAdapter,
  WebhookHeaders,
} from '../messaging/messaging.types';
import { ATTEMPT_LIMITER, AttemptLimiter } from '../routing/attempt-limiter';
import { Replies } from '../routing/commands';
import { LINK_LIMITS } from '../routing/link-flow.service';
import { ContextTokenService } from './context-token.service';

export interface GateInput {
  rawBodyBase64: string;
  headers: Record<string, string | string[] | undefined>;
}

export type GateDecision =
  | { allow: false; reason: string }
  | {
      allow: true;
      userId: string;
      correlationId: string;
      contextToken: string;
      replyKey: string;
      session: string;
      chatId: string;
      messageId: string;
      text: string;
      /** Set when the gate handled `link <CODE>` directly and n8n should only send the reply. */
      directReply?: string;
    };

const GLOBAL_LINK_KEY = 'link:global';
const senderLinkKey = (senderId: string) => `link:sender:${senderId}`;

/**
 * Trust boundary for inbound WhatsApp webhooks forwarded by n8n.
 * Verifies WAHA HMAC over exact raw bytes, rejects stale/non-DM/duplicate events,
 * resolves @lid/@c.us senders, handles rate-limited `link <CODE>`, and issues a
 * signed per-request contextToken.
 */
@Injectable()
export class GateService {
  private readonly logger = new Logger(GateService.name);

  constructor(
    @Inject(MESSAGING_ADAPTER) private readonly adapter: MessagingAdapter,
    @Inject(DEDUP_STORE) private readonly dedup: DedupStore,
    private readonly identity: IdentityService,
    private readonly audit: AuditService,
    @Inject(ATTEMPT_LIMITER) private readonly limiter: AttemptLimiter,
    private readonly contextTokens: ContextTokenService,
  ) {}

  async evaluate(input: GateInput): Promise<GateDecision> {
    const rawBody = Buffer.from(String(input.rawBodyBase64 || ''), 'base64');
    const headers = this.normalizeHeaders(input.headers ?? {});
    if (!this.adapter.verifySignature(rawBody, headers)) {
      return this.deny('bad_hmac');
    }

    let messages: InboundMessage[];
    let session = MessagingConfig.session;
    try {
      const parsed = JSON.parse(rawBody.toString('utf8')) as {
        session?: string;
      };
      if (typeof parsed.session === 'string' && parsed.session) {
        session = parsed.session;
      }
      messages = this.adapter.parseWebhook(rawBody, headers);
    } catch {
      return this.deny('bad_json');
    }

    const msg = messages[0];
    if (!msg) return this.deny('ignored_event');

    const ageMs = Date.now() - msg.timestamp;
    if (ageMs > MessagingConfig.maxEventAgeMs) {
      return this.deny('stale');
    }

    const user = await this.identity.resolveUserBySender(msg.senderId);
    if (!user) {
      return this.handleUnknownSender(msg, session);
    }
    const userId = user.id;

    // Dedup checked AFTER sender resolution so unknown senders cannot poison the table.
    const claimed = await this.dedup.claim(
      `${msg.provider}:${msg.providerMessageId}`,
      MessagingConfig.dedupTtlSeconds,
    );
    if (!claimed) return this.deny('duplicate', userId);

    const correlationId = randomUUID();
    const contextToken = this.contextTokens.issue(userId, correlationId);
    return {
      allow: true,
      userId,
      correlationId,
      contextToken,
      replyKey: `reply:${msg.provider}:${msg.providerMessageId}`,
      session,
      chatId: msg.chatId,
      messageId: msg.providerMessageId,
      text: msg.text,
    };
  }

  /** Atomic reply idempotency claim so a replayed n8n run never double-sends. */
  async claimReply(replyKey: string): Promise<boolean> {
    if (!replyKey) return false;
    return this.dedup.claim(`reply-sent:${replyKey}`, 24 * 60 * 60);
  }

  private async handleUnknownSender(
    msg: InboundMessage,
    session: string,
  ): Promise<GateDecision> {
    const code = LINK_COMMAND.exec(msg.text.trim())?.[1];
    if (!code) {
      this.logger.warn(`Silent drop unknown sender for ${msg.providerMessageId}`);
      return this.deny('unknown_sender');
    }

    const [bySender, total] = await Promise.all([
      this.limiter.count(senderLinkKey(msg.senderId)),
      this.limiter.count(GLOBAL_LINK_KEY),
    ]);
    if (
      bySender >= LINK_LIMITS.perSender.max ||
      total >= LINK_LIMITS.global.max
    ) {
      await this.auditLink(null, 'deny', 'rate_limited', msg.providerMessageId);
      return this.deny('link_rate_limited');
    }

    let linkedUserId: string;
    try {
      linkedUserId = (await this.identity.linkSender(msg.senderId, code)).id;
    } catch (err) {
      if (!(err instanceof HttpException)) throw err;
      await Promise.all([
        this.limiter.hit(
          senderLinkKey(msg.senderId),
          LINK_LIMITS.perSender.windowSeconds,
        ),
        this.limiter.hit(GLOBAL_LINK_KEY, LINK_LIMITS.global.windowSeconds),
      ]);
      await this.auditLink(null, 'deny', 'invalid_code', msg.providerMessageId);
      return this.deny('invalid_link_code');
    }

    await this.auditLink(
      linkedUserId,
      'allow',
      'linked',
      msg.providerMessageId,
    );
    const correlationId = randomUUID();
    return {
      allow: true,
      userId: linkedUserId,
      correlationId,
      contextToken: this.contextTokens.issue(linkedUserId, correlationId),
      replyKey: `reply:${msg.provider}:${msg.providerMessageId}`,
      session,
      chatId: msg.chatId,
      messageId: msg.providerMessageId,
      text: msg.text,
      directReply: Replies.linked,
    };
  }

  private deny(reason: string, userId?: string): GateDecision {
    if (userId) {
      this.logger.debug(`Gate drop (${reason}) for user ${userId}`);
    }
    return { allow: false, reason };
  }

  private normalizeHeaders(
    headers: Record<string, string | string[] | undefined>,
  ): WebhookHeaders {
    const out: WebhookHeaders = {};
    for (const [k, v] of Object.entries(headers)) {
      out[k.toLowerCase()] = v;
    }
    return out;
  }

  private auditLink(
    userId: string | null,
    decision: 'allow' | 'deny',
    outcome: string,
    correlationId: string,
  ) {
    return this.audit.record({
      userId,
      actor: 'whatsapp_sender',
      action: 'identity.link',
      target: 'whatsapp_identity',
      decision,
      outcome,
      correlationId,
    });
  }
}
