import { BadRequestException, Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { MessagingConfig } from './messaging.config';
import {
  InboundMessage,
  MessagingAdapter,
  WebhookHeaders,
} from './messaging.types';

interface WahaEvent {
  id?: string;
  timestamp?: number;
  event?: string;
  payload?: {
    id?: string;
    from?: string;
    fromMe?: boolean;
    body?: string;
  };
}

const DIRECT_CHAT = /@(c\.us|lid)$/; // drops @g.us, @newsletter, status@broadcast

@Injectable()
export class WahaAdapter implements MessagingAdapter {
  readonly provider = 'waha';

  /** X-Webhook-Hmac = hex(HMAC-SHA512(key, raw body)); compared in constant time. */
  verifySignature(rawBody: Buffer, headers: WebhookHeaders): boolean {
    const key = MessagingConfig.webhookHmacKey;
    const given = headers['x-webhook-hmac'];
    const algorithm = headers['x-webhook-hmac-algorithm'];
    if (!key || typeof given !== 'string') return false;
    if (algorithm !== undefined && algorithm !== 'sha512') return false;
    const expected = createHmac('sha512', key).update(rawBody).digest();
    const actual = Buffer.from(given, 'hex');
    return (
      actual.length === expected.length && timingSafeEqual(actual, expected)
    );
  }

  parseWebhook(rawBody: Buffer): InboundMessage[] {
    let event: WahaEvent;
    try {
      event = JSON.parse(rawBody.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid JSON');
    }
    const payload = event?.payload;
    if (event?.event !== 'message' || !payload) return [];
    const { id, from, fromMe, body } = payload;
    if (!id || !from || fromMe || !DIRECT_CHAT.test(from)) return [];
    if (typeof body !== 'string' || !body.trim()) return [];
    return [
      {
        provider: this.provider,
        providerMessageId: id,
        chatId: from,
        senderId: from,
        text: body,
        timestamp:
          typeof event.timestamp === 'number' ? event.timestamp : Date.now(),
      },
    ];
  }

  async sendText(chatId: string, text: string, replyToMessageId?: string) {
    await this.post('/api/sendText', {
      chatId,
      text,
      reply_to: replyToMessageId,
    });
  }

  async markRead(chatId: string) {
    await this.post('/api/sendSeen', { chatId });
  }

  async startTyping(chatId: string) {
    await this.post('/api/startTyping', { chatId });
  }

  async stopTyping(chatId: string) {
    await this.post('/api/stopTyping', { chatId });
  }

  async health(): Promise<boolean> {
    try {
      const res = await fetch(
        `${MessagingConfig.baseUrl}/api/sessions/${MessagingConfig.session}`,
        { headers: { 'X-Api-Key': MessagingConfig.apiKey } },
      );
      if (!res.ok) return false;
      const session = (await res.json()) as { status?: string };
      return session.status === 'WORKING';
    } catch {
      return false;
    }
  }

  private async post(path: string, body: Record<string, unknown>) {
    const res = await fetch(`${MessagingConfig.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Api-Key': MessagingConfig.apiKey,
      },
      body: JSON.stringify({ session: MessagingConfig.session, ...body }),
    });
    if (!res.ok) throw new Error(`WAHA ${path} -> HTTP ${res.status}`);
  }
}
