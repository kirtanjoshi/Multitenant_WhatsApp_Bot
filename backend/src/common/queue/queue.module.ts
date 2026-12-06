import { BullModule } from '@nestjs/bullmq';
import { DynamicModule, Module } from '@nestjs/common';
import { AppConfig } from '../../config/app.config';
import { BullJobQueue } from './bull-job-queue';
import { InlineJobQueue } from './inline-job-queue';
import { JOB_QUEUE_NAME, JobHandlerRegistry, JobQueue } from './job-queue';
import { JobsProcessor } from './jobs.processor';

/**
 * Background jobs. With Redis configured, jobs go through BullMQ (durable, retried, shared by
 * all servers); without it they run in-process so development and tests need nothing extra.
 */
@Module({})
export class QueueModule {
  static register(): DynamicModule {
    const redis = AppConfig.redis;

    if (!redis.host) {
      return {
        module: QueueModule,
        global: true,
        providers: [
          JobHandlerRegistry,
          InlineJobQueue,
          { provide: JobQueue, useExisting: InlineJobQueue },
        ],
        exports: [JobQueue, JobHandlerRegistry],
      };
    }

    return {
      module: QueueModule,
      global: true,
      imports: [
        BullModule.forRoot({
          connection: {
            host: redis.host,
            port: redis.port,
            password: redis.password,
            tls: redis.tls ? {} : undefined,
          },
          // BullMQ cannot use ioredis' keyPrefix, so the project prefix goes in its own option.
          prefix: `${redis.keyPrefix}bull`,
        }),
        BullModule.registerQueue({
          name: JOB_QUEUE_NAME,
          defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 5_000 },
            removeOnComplete: { age: 3_600, count: 1_000 },
            removeOnFail: { age: 7 * 24 * 3_600 },
          },
        }),
      ],
      providers: [
        JobHandlerRegistry,
        BullJobQueue,
        JobsProcessor,
        { provide: JobQueue, useExisting: BullJobQueue },
      ],
      exports: [JobQueue, JobHandlerRegistry],
    };
  }
}
