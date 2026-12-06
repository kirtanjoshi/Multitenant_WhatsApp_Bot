import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { redactRecord } from '../audit/audit.redaction';
import { JobRecord } from './job-record.entity';
import { canTransition, JobStatus } from './job-status';

export interface CreateJobRecordInput {
  userId: string;
  integration: string;
  tool: string;
  arguments?: Record<string, unknown>;
  correlationId?: string | null;
}

const FINISHED: JobStatus[] = [
  'succeeded',
  'failed',
  'cancelled',
  'expired',
  'unknown',
];

@Injectable()
export class JobRecordService {
  constructor(
    @InjectRepository(JobRecord) private readonly repo: Repository<JobRecord>,
  ) {}

  create(input: CreateJobRecordInput): Promise<JobRecord> {
    return this.repo.save(
      this.repo.create({
        userId: input.userId,
        integration: input.integration,
        tool: input.tool,
        arguments: redactRecord(input.arguments),
        status: 'accepted',
        attempt: 0,
        correlationId: input.correlationId ?? null,
      }),
    );
  }

  /** Moves the job to `to`, or throws if the lifecycle does not allow it. */
  async transition(
    id: string,
    to: JobStatus,
    error?: string,
  ): Promise<JobRecord> {
    const job = await this.repo.findOneBy({ id });
    if (!job) throw new NotFoundException(`Job ${id} not found`);
    if (!canTransition(job.status, to)) {
      throw new Error(`Illegal job transition ${job.status} -> ${to}`);
    }
    job.status = to;
    if (to === 'running') {
      job.attempt += 1;
      job.startedAt = new Date();
    }
    if (FINISHED.includes(to)) job.finishedAt = new Date();
    job.error = error ? error.slice(0, 300) : null;
    return this.repo.save(job);
  }
}
