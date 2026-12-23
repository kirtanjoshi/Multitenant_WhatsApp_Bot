import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  JobHandlerRegistry,
  JobPayload,
  JobQueue,
} from '../../../common/queue/job-queue';
import { AmbiguousSendError } from './ambiguous-send.error';
import { MESSAGE_SENDER, MessageSender, ReplyButtons } from './message-sender';
import { OutboundMessage } from './outbound-message.entity';
import { SendPacer } from './send-pacer';

export const OUTBOUND_SEND_JOB = 'outbound.send';
const UNIQUE_VIOLATION = '23505';

export interface EnqueueOutboundInput {
  userId: string;
  recipientSenderId: string;
  text: string;
  idempotencyKey: string;
  buttons?: ReplyButtons;
}

@Injectable()
export class OutboundMessageService implements OnModuleInit {
  private readonly log = new Logger(OutboundMessageService.name);
  readonly pacer = new SendPacer();

  constructor(
    @InjectRepository(OutboundMessage)
    private readonly repo: Repository<OutboundMessage>,
    private readonly queue: JobQueue,
    private readonly registry: JobHandlerRegistry,
    @Inject(MESSAGE_SENDER) private readonly sender: MessageSender,
  ) {}

  onModuleInit() {
    this.registry.register(OUTBOUND_SEND_JOB, (payload) =>
      this.handle(payload),
    );
  }

  /** Persists the message once per idempotencyKey, then queues it. The same key never sends twice. */
  async enqueue(input: EnqueueOutboundInput): Promise<OutboundMessage> {
    const existing = await this.repo.findOneBy({
      idempotencyKey: input.idempotencyKey,
    });
    if (existing) return existing;

    let row: OutboundMessage;
    try {
      row = await this.repo.save(
        this.repo.create({
          ...input,
          status: 'pending',
          providerMessageId: null,
          attempts: 0,
          buttons: input.buttons ?? null,
        }),
      );
    } catch (err) {
      if ((err as { code?: string }).code !== UNIQUE_VIOLATION) throw err;
      return await this.repo.findOneByOrFail({
        idempotencyKey: input.idempotencyKey,
      });
    }
    await this.queue.add(OUTBOUND_SEND_JOB, { outboundId: row.id });
    return row;
  }

  /** Job handler. Throws on transient failure (queue retries); swallows ambiguous ones. */
  async handle(payload: JobPayload): Promise<void> {
    const row = await this.repo.findOneBy({ id: String(payload.outboundId) });
    if (!row)
      throw new Error(
        `Outbound message ${String(payload.outboundId)} not found`,
      );
    if (row.status === 'sent' || row.status === 'unknown') return;

    await this.pacer.wait();
    row.attempts += 1;
    try {
      const result = await this.sender.sendText(
        row.recipientSenderId,
        row.text,
        row.idempotencyKey,
        row.buttons ?? undefined,
      );
      row.status = 'sent';
      row.providerMessageId = result?.providerMessageId ?? null;
      await this.repo.save(row);
    } catch (err) {
      if (err instanceof AmbiguousSendError) {
        row.status = 'unknown';
        await this.repo.save(row);
        this.log.warn(`Outbound ${row.id} outcome unknown; not retrying`);
        return;
      }
      row.status = 'failed';
      await this.repo.save(row);
      throw err;
    }
  }
}
