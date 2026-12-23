import { JobHandlerRegistry, JobQueue } from '../../common/queue/job-queue';
import { redact } from './audit/audit.redaction';
import { AuditEvent } from './audit/audit-event.entity';
import { AuditService } from './audit/audit.service';
import { JobRecord } from './jobs/job-record.entity';
import { JobRecordService } from './jobs/job-record.service';
import { AmbiguousSendError } from './outbound/ambiguous-send.error';
import { MessageSender } from './outbound/message-sender';
import { OutboundMessage } from './outbound/outbound-message.entity';
import {
  OutboundMessageService,
  OUTBOUND_SEND_JOB,
} from './outbound/outbound-message.service';
import { SendPacer } from './outbound/send-pacer';
import { fakeRepository } from './testing/fake-repository';

describe('audit redaction', () => {
  it('strips secrets, bodies and long strings', async () => {
    const out = redact({
      token: 'abc',
      nested: { apiKey: 'k', messageText: 'hi', ok: 'fine' },
      long: 'x'.repeat(500),
      n: 1,
    }) as Record<string, unknown>;
    expect(out.token).toBe('[redacted]');
    expect(out.nested).toEqual({
      apiKey: '[redacted]',
      messageText: '[redacted]',
      ok: 'fine',
    });
    expect(out.long).toBe('[truncated]');
    expect(out.n).toBe(1);
  });

  it('records with 30 day expiry and sanitized metadata', async () => {
    const repo = fakeRepository<AuditEvent>();
    const event = await new AuditService(repo).record({
      userId: null,
      actor: 'system',
      action: 'a',
      target: 't',
      decision: 'allow',
      outcome: 'ok',
      metadata: { password: 'p' },
    });
    expect(event.metadata).toEqual({ password: '[redacted]' });
    const days = (event.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
  });
});

describe('job record transitions', () => {
  it('follows the lifecycle and rejects illegal moves', async () => {
    const svc = new JobRecordService(fakeRepository<JobRecord>());
    const job = await svc.create({
      userId: 'u',
      integration: 'zenith',
      tool: 'x',
      arguments: { token: 't' },
    });
    expect(job.arguments).toEqual({ token: '[redacted]' });
    await svc.transition(job.id, 'queued');
    const running = await svc.transition(job.id, 'running');
    expect(running.attempt).toBe(1);
    await expect(svc.transition(job.id, 'queued')).rejects.toThrow('Illegal');
    const done = await svc.transition(job.id, 'succeeded');
    expect(done.finishedAt).toBeTruthy();
    await expect(svc.transition(job.id, 'failed')).rejects.toThrow('Illegal');
  });
});

describe('OutboundMessageService', () => {
  function setup(sendText: MessageSender['sendText']) {
    const repo = fakeRepository<OutboundMessage>('idempotencyKey');
    const registry = new JobHandlerRegistry();
    const queue = {
      add: jest.fn(async () => undefined),
    } as unknown as JobQueue;
    const sender = { sendText: jest.fn(sendText) };
    const svc = new OutboundMessageService(repo, queue, registry, sender);
    (svc as { pacer: SendPacer }).pacer = new SendPacer(
      0,
      0,
      async () => undefined,
    );
    svc.onModuleInit();
    return { svc, repo, queue, sender, registry };
  }
  const input = {
    userId: 'u',
    recipientSenderId: '977',
    text: 'hi',
    idempotencyKey: 'k1',
  };

  it('same key enqueued twice sends once; retry after success does not resend', async () => {
    const { svc, queue, sender, registry } = setup(async () => ({
      providerMessageId: 'p1',
    }));
    const a = await svc.enqueue(input);
    const b = await svc.enqueue(input);
    expect(b.id).toBe(a.id);
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(OUTBOUND_SEND_JOB, {
      outboundId: a.id,
    });
    await registry.handle(OUTBOUND_SEND_JOB, { outboundId: a.id });
    await registry.handle(OUTBOUND_SEND_JOB, { outboundId: a.id });
    expect(sender.sendText).toHaveBeenCalledTimes(1);
    expect(a.status).toBe('sent');
    expect(a.providerMessageId).toBe('p1');
  });

  it('transient failure throws then succeeds on retry', async () => {
    let calls = 0;
    const { svc, registry } = setup(async () => {
      if (++calls === 1) throw new Error('503');
    });
    const row = await svc.enqueue(input);
    await expect(
      registry.handle(OUTBOUND_SEND_JOB, { outboundId: row.id }),
    ).rejects.toThrow('503');
    expect(row.status).toBe('failed');
    await registry.handle(OUTBOUND_SEND_JOB, { outboundId: row.id });
    expect(row.status).toBe('sent');
    expect(row.attempts).toBe(2);
  });

  it('ambiguous error marks unknown and is never retried', async () => {
    const { svc, sender, registry } = setup(async () => {
      throw new AmbiguousSendError();
    });
    const row = await svc.enqueue(input);
    await registry.handle(OUTBOUND_SEND_JOB, { outboundId: row.id });
    expect(row.status).toBe('unknown');
    await registry.handle(OUTBOUND_SEND_JOB, { outboundId: row.id });
    expect(sender.sendText).toHaveBeenCalledTimes(1);
  });

  it('persists buttons and forwards them to the sender (WHATSAPP-55)', async () => {
    const { svc, repo, sender, registry } = setup(async () => ({
      providerMessageId: 'p1',
    }));
    const buttons = [[{ text: 'Status', command: '/status' }]];
    const row = await svc.enqueue({ ...input, idempotencyKey: 'k2', buttons });
    expect(repo.rows.find((r) => r.id === row.id)?.buttons).toEqual(buttons);
    await registry.handle(OUTBOUND_SEND_JOB, { outboundId: row.id });
    expect(sender.sendText).toHaveBeenCalledWith(
      row.recipientSenderId,
      row.text,
      row.idempotencyKey,
      buttons,
    );
  });

  it('persists null when no buttons are given', async () => {
    const { svc, repo } = setup(async () => ({ providerMessageId: 'p1' }));
    const row = await svc.enqueue({ ...input, idempotencyKey: 'k3' });
    expect(repo.rows.find((r) => r.id === row.id)?.buttons).toBeNull();
  });
});
