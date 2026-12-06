import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import type { Queue } from 'bullmq';
import {
  JOB_QUEUE_NAME,
  JobHandlerRegistry,
  JobPayload,
  JobQueue,
} from './job-queue';

/**
 * Queues the job in Redis. A worker (on any server) runs it and, if the handler throws, retries
 * with exponential backoff (see the queue's default options in QueueModule).
 *
 * If Redis cannot be reached when the job is added, it runs once in this process instead, so
 * a Redis outage costs the retries but not the work.
 */
@Injectable()
export class BullJobQueue extends JobQueue {
  private readonly log = new Logger(BullJobQueue.name);

  constructor(
    @InjectQueue(JOB_QUEUE_NAME) private readonly queue: Queue,
    private readonly registry: JobHandlerRegistry,
  ) {
    super();
  }

  async add(name: string, payload: JobPayload): Promise<void> {
    try {
      await this.queue.add(name, payload);
    } catch (err) {
      this.log.warn(
        `Could not queue "${name}" (${(err as Error).message}); running it now instead`,
      );
      this.registry.handle(name, payload).catch((e) => {
        this.log.error(`Job "${name}" failed: ${e?.message}`, e?.stack);
      });
    }
  }
}
