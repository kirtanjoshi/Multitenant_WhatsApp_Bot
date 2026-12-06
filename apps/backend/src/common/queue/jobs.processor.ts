import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { JOB_QUEUE_NAME, JobHandlerRegistry, JobPayload } from './job-queue';

/** The worker: runs queued jobs through the registered handlers. A throw makes BullMQ retry. */
@Processor(JOB_QUEUE_NAME, { concurrency: 5 })
export class JobsProcessor extends WorkerHost {
  constructor(private readonly registry: JobHandlerRegistry) {
    super();
  }

  async process(job: Job<JobPayload>): Promise<void> {
    await this.registry.handle(job.name, job.data);
  }
}
