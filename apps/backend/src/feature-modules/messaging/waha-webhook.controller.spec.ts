import { UnauthorizedException } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { InMemoryDedupStore } from './dedup.store';
import { InboundPipeline } from './inbound-pipeline';
import { InboundHandler, SenderResolver } from './messaging.types';
import { WahaAdapter } from './waha.adapter';
import { WahaWebhookController } from './waha-webhook.controller';

const KEY = 'test-key';
process.env.WAHA_WEBHOOK_HMAC_KEY = KEY;

const sign = (body: Buffer) =>
  createHmac('sha512', KEY).update(body).digest('hex');

function event(payload: object, timestamp = Date.now()) {
  return Buffer.from(
    JSON.stringify({
      id: 'evt',
      event: 'message',
      session: 'default',
      timestamp,
      payload,
    }),
  );
}
const dm = {
  id: 'false_111@lid_AAA',
  from: '111@lid',
  fromMe: false,
  body: 'secret text',
};

function setup(known = true) {
  const handler = {
    handle: jest.fn().mockResolvedValue(undefined),
    handleLinkAttempt: jest.fn().mockResolvedValue(undefined),
  } satisfies InboundHandler;
  const resolver: SenderResolver = {
    resolveUserBySender: jest
      .fn()
      .mockResolvedValue(known ? { id: 'u1' } : null),
  };
  const adapter = new WahaAdapter();
  const send = jest.spyOn(adapter, 'sendText');
  const controller = new WahaWebhookController(
    adapter,
    new InboundPipeline(new InMemoryDedupStore(), resolver, handler),
  );
  const post = (rawBody: Buffer, signature: string | null = sign(rawBody)) =>
    controller.receive({
      rawBody,
      headers: {
        'x-webhook-hmac': signature ?? undefined,
        'x-webhook-hmac-algorithm': 'sha512',
      },
    } as never);
  return { handler, send, post };
}

describe('WahaWebhookController', () => {
  it('accepts a valid signature and hands the message over', async () => {
    const { handler, post } = setup();
    await post(event(dm));
    expect(handler.handle).toHaveBeenCalledTimes(1);
    expect(handler.handle).toHaveBeenCalledWith(
      expect.objectContaining({ providerMessageId: dm.id }),
      { id: 'u1' },
    );
  });

  it('rejects tampered and missing signatures', async () => {
    const { handler, post } = setup();
    const body = event(dm);
    await expect(
      post(Buffer.concat([body, Buffer.from(' ')]), sign(body)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(post(body, null)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('handles a duplicate delivery once (AT-02)', async () => {
    const { handler, post } = setup();
    await post(event(dm));
    await post(event(dm));
    expect(handler.handle).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['group', { ...dm, from: '123-456@g.us' }],
    ['self', { ...dm, fromMe: true }],
    ['status', { ...dm, from: 'status@broadcast' }],
  ])('ignores %s messages', async (_name, payload) => {
    const { handler, post } = setup();
    await expect(post(event(payload))).resolves.toEqual({ ok: true });
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('does nothing for an unknown sender (AT-01)', async () => {
    const { handler, send, post } = setup(false);
    await expect(post(event(dm))).resolves.toEqual({ ok: true });
    expect(handler.handle).not.toHaveBeenCalled();
    expect(handler.handleLinkAttempt).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('passes only an exact link command from an unknown sender', async () => {
    const { handler, send, post } = setup(false);
    const texts = ['link ABCDE23456 please', 'pls link ABCDE23456', 'link'];
    for (const [i, body] of texts.entries()) {
      await post(event({ ...dm, id: `false_111@lid_N${i}`, body }));
    }
    expect(handler.handleLinkAttempt).not.toHaveBeenCalled();
    await post(
      event({ ...dm, id: 'false_111@lid_OK', body: 'link abcde23456' }),
    );
    expect(handler.handleLinkAttempt).toHaveBeenCalledTimes(1);
    expect(handler.handle).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('ignores stale events', async () => {
    const { handler, post } = setup();
    await post(event(dm, Date.now() - 6 * 60 * 1000));
    expect(handler.handle).not.toHaveBeenCalled();
  });
});
