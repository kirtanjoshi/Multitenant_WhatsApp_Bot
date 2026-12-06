import {
  BadRequestException,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { AppConfig } from '../../config/app.config';
import { AuditService } from '../automation/audit/audit.service';
import { IdentityService } from '../identity/identity.service';
import { InMemoryDedupStore } from '../messaging/dedup.store';
import { MessagingConfig } from '../messaging/messaging.config';
import { WahaAdapter } from '../messaging/waha.adapter';
import { InMemoryAttemptLimiter } from '../routing/attempt-limiter';
import { ConversationContextService } from '../routing/conversation-context.service';
import { ContextTokenService } from './context-token.service';
import { ControlPlaneController } from './control-plane.controller';
import { GateService } from './gate.service';
import { InternalServiceGuard } from './internal-service.guard';
import { UsageTrackerService } from './usage-tracker.service';

function signWaha(payload: object, key = 'test-hmac-key') {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8');
  const sig = createHmac('sha512', key).update(raw).digest('hex');
  return {
    rawBodyBase64: raw.toString('base64'),
    headers: { 'x-webhook-hmac': sig, 'x-webhook-hmac-algorithm': 'sha512' },
  };
}

describe('ControlPlane (Sprint 2 / M1)', () => {
  const origHmacKey = process.env.WAHA_WEBHOOK_HMAC_KEY;

  beforeEach(() => {
    process.env.WAHA_WEBHOOK_HMAC_KEY = 'test-hmac-key';
  });

  afterAll(() => {
    if (origHmacKey === undefined) delete process.env.WAHA_WEBHOOK_HMAC_KEY;
    else process.env.WAHA_WEBHOOK_HMAC_KEY = origHmacKey;
  });

  describe('InternalServiceGuard', () => {
    const guard = new InternalServiceGuard();
    const ctxFor = (authorization?: string) =>
      ({
        switchToHttp: () => ({
          getRequest: () => ({ headers: { authorization } }),
        }),
      }) as unknown as ExecutionContext;

    it('allows requests with the configured internal service bearer token', () => {
      expect(
        guard.canActivate(
          ctxFor(`Bearer ${AppConfig.controlPlane.serviceToken}`),
        ),
      ).toBe(true);
    });

    it('rejects missing or invalid bearer tokens', () => {
      expect(() => guard.canActivate(ctxFor(undefined))).toThrow(
        UnauthorizedException,
      );
      expect(() => guard.canActivate(ctxFor('Bearer wrong-token'))).toThrow(
        UnauthorizedException,
      );
    });
  });

  describe('ContextTokenService', () => {
    const tokens = new ContextTokenService();

    it('issues and verifies signed user context tokens', () => {
      const token = tokens.issue('user-1', 'corr-1', 60);
      const parsed = tokens.verify(token);
      expect(parsed.userId).toBe('user-1');
      expect(parsed.correlationId).toBe('corr-1');
    });

    it('rejects tampered or expired context tokens', () => {
      const token = tokens.issue('user-1', 'corr-1', 60);
      expect(() => tokens.verify(`${token}tampered`)).toThrow(
        UnauthorizedException,
      );
      const expired = tokens.issue('user-1', 'corr-1', -10);
      expect(() => tokens.verify(expired)).toThrow(UnauthorizedException);
      expect(() => tokens.verify(undefined)).toThrow(UnauthorizedException);
    });
  });

  describe('GateService & ControlPlaneController', () => {
    let gate: GateService;
    let controller: ControlPlaneController;
    let dedup: InMemoryDedupStore;
    let limiter: InMemoryAttemptLimiter;
    let tokens: ContextTokenService;
    let auditRecords: unknown[];
    let resolveSender: jest.Mock;
    let linkSender: jest.Mock;
    let contextMap: Map<string, { userId: string; conversationId: string; recentTurns: unknown[]; selectedIntegrationId: string | null }>;

    beforeEach(() => {
      dedup = new InMemoryDedupStore();
      limiter = new InMemoryAttemptLimiter();
      tokens = new ContextTokenService();
      auditRecords = [];
      resolveSender = jest.fn();
      linkSender = jest.fn();
      contextMap = new Map();

      const audit = {
        record: jest.fn(async (e) => {
          auditRecords.push(e);
        }),
      } as unknown as AuditService;
      const identity = {
        resolveUserBySender: resolveSender,
        linkSender,
      } as unknown as IdentityService;
      const contextService = {
        find: jest.fn(async (userId: string, conversationId: string) => {
          return contextMap.get(`${userId}:${conversationId}`) ?? null;
        }),
        update: jest.fn(
          async (
            userId: string,
            conversationId: string,
            change: { turns?: unknown[]; selectedIntegrationId?: string | null },
          ) => {
            const key = `${userId}:${conversationId}`;
            const cur = contextMap.get(key) ?? {
              userId,
              conversationId,
              recentTurns: [],
              selectedIntegrationId: null,
            };
            const updated = {
              ...cur,
              recentTurns: [...cur.recentTurns, ...(change.turns ?? [])],
              selectedIntegrationId:
                change.selectedIntegrationId !== undefined
                  ? change.selectedIntegrationId
                  : cur.selectedIntegrationId,
            };
            contextMap.set(key, updated);
            return updated;
          },
        ),
        reset: jest.fn(async (userId: string, conversationId: string) => {
          contextMap.delete(`${userId}:${conversationId}`);
        }),
      } as unknown as ConversationContextService;

      gate = new GateService(
        new WahaAdapter(),
        dedup,
        identity,
        audit,
        limiter,
        tokens,
      );
      controller = new ControlPlaneController(
        gate,
        tokens,
        contextService,
        audit,
        new UsageTrackerService(),
      );
    });

    it('drops bad HMAC, stale, group, and unknown sender events silently', async () => {
      const badHmac = await gate.evaluate({
        rawBodyBase64: Buffer.from('{}').toString('base64'),
        headers: { 'x-webhook-hmac': '00'.repeat(64) },
      });
      expect(badHmac).toEqual({ allow: false, reason: 'bad_hmac' });

      const stale = await gate.evaluate(
        signWaha({
          event: 'message',
          timestamp: Date.now() - 10 * 60 * 1000,
          payload: { id: 'm1', from: '111@lid', fromMe: false, body: 'hi' },
        }),
      );
      expect(stale).toEqual({ allow: false, reason: 'stale' });

      const group = await gate.evaluate(
        signWaha({
          event: 'message',
          timestamp: Date.now(),
          payload: { id: 'm2', from: '123@g.us', fromMe: false, body: 'hi' },
        }),
      );
      expect(group).toEqual({ allow: false, reason: 'ignored_event' });

      resolveSender.mockResolvedValue(null);
      const unknown = await gate.evaluate(
        signWaha({
          event: 'message',
          timestamp: Date.now(),
          payload: { id: 'm3', from: '999@lid', fromMe: false, body: 'hi' },
        }),
      );
      expect(unknown).toEqual({ allow: false, reason: 'unknown_sender' });
    });

    it('allows known @lid sender, issues contextToken, and blocks replay duplicates', async () => {
      resolveSender.mockResolvedValue({ id: 'user-alice' });
      const input = signWaha({
        session: 'default',
        event: 'message',
        timestamp: Date.now(),
        payload: { id: 'm10', from: '215478576377933@lid', fromMe: false, body: 'ping' },
      });

      const first = await gate.evaluate(input);
      expect(first.allow).toBe(true);
      if (first.allow) {
        expect(first.userId).toBe('user-alice');
        expect(first.chatId).toBe('215478576377933@lid');
        expect(tokens.verify(first.contextToken).userId).toBe('user-alice');
      }

      const replay = await gate.evaluate(input);
      expect(replay).toEqual({ allow: false, reason: 'duplicate' });
    });

    it('handles valid link <CODE> for unknown senders and silently drops invalid codes', async () => {
      resolveSender.mockResolvedValue(null);
      linkSender.mockRejectedValueOnce(new BadRequestException('bad code'));
      const badLink = await gate.evaluate(
        signWaha({
          event: 'message',
          timestamp: Date.now(),
          payload: {
            id: 'm20',
            from: '212540852306062@lid',
            fromMe: false,
            body: 'link ABCDEFGH23',
          },
        }),
      );
      expect(badLink).toEqual({ allow: false, reason: 'invalid_link_code' });

      linkSender.mockResolvedValueOnce({ id: 'user-bob' });
      const goodLink = await gate.evaluate(
        signWaha({
          event: 'message',
          timestamp: Date.now(),
          payload: {
            id: 'm21',
            from: '212540852306062@lid',
            fromMe: false,
            body: 'link VALIDCODE2',
          },
        }),
      );
      expect(goodLink.allow).toBe(true);
      if (goodLink.allow) {
        expect(goodLink.userId).toBe('user-bob');
        expect(goodLink.directReply).toBeTruthy();
      }
    });

    it('enforces per-user context isolation and reply idempotency claim', async () => {
      const aliceToken = tokens.issue('user-alice', 'corr-a');
      const bobToken = tokens.issue('user-bob', 'corr-b');

      await controller.putContext(aliceToken, {
        conversationId: 'chat-1',
        turns: [{ role: 'user', text: 'alice secret' }],
      });

      const bobView = await controller.getContext(bobToken, 'chat-1');
      expect(bobView.recentTurns).toEqual([]);

      const aliceView = await controller.getContext(aliceToken, 'chat-1');
      expect(aliceView.recentTurns).toHaveLength(1);

      expect(await controller.claimReply(aliceToken, { replyKey: 'r1' })).toEqual({
        claimed: true,
      });
      expect(await controller.claimReply(aliceToken, { replyKey: 'r1' })).toEqual({
        claimed: false,
      });
    });
  });
});
