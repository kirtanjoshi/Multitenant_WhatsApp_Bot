import { Injectable, Logger } from '@nestjs/common';
import { JobHandlerRegistry, JobPayload, JobQueue } from './job-queue';

/**
 * Used when no Redis is configured (local development, tests): the job runs right away in this
 * process, without blocking the caller and without retries. A failure is logged and lost.
 */
@Injectable()
export class InlineJobQueue extends JobQueue {
  private readonly log = new Logger(InlineJobQueue.name);

  constructor(private readonly registry: JobHandlerRegistry) {
    super();
  }

  async add(name: string, payload: JobPayload): Promise<void> {
    setImmediate(() => {
      this.registry.handle(name, payload).catch((err) => {
        this.log.error(`Job "${name}" failed: ${err?.message}`, err?.stack);
      });
    });
  }
}
