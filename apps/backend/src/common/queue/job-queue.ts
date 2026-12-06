import { Injectable, Logger } from '@nestjs/common';

/** Name of the one BullMQ queue; handlers are told apart by job name. */
export const JOB_QUEUE_NAME = 'jobs';

export type JobPayload = Record<string, unknown>;
export type JobHandler = (payload: JobPayload) => Promise<void>;

/**
 * Hands work to a background worker, so a slow or failing side effect (notifications, email)
 * never delays or fails the request that caused it.
 *
 * Payloads must be small and JSON-safe: send ids and reload the data in the handler, so a retry
 * minutes later sees the current state rather than a stale snapshot.
 */
export abstract class JobQueue {
  abstract add(name: string, payload: JobPayload): Promise<void>;
}

/** Which function runs for which job name. Domains register theirs when the app starts. */
@Injectable()
export class JobHandlerRegistry {
  private readonly log = new Logger(JobHandlerRegistry.name);
  private readonly handlers = new Map<string, JobHandler>();

  register(name: string, handler: JobHandler) {
    if (this.handlers.has(name)) {
      throw new Error(`A handler for job "${name}" is already registered`);
    }
    this.handlers.set(name, handler);
  }

  has(name: string) {
    return this.handlers.has(name);
  }

  /** Runs the handler. An unknown name or a failing handler throws, so the queue can retry. */
  async handle(name: string, payload: JobPayload): Promise<void> {
    const handler = this.handlers.get(name);
    if (!handler) throw new Error(`No handler registered for job "${name}"`);
    this.log.debug(`Running job "${name}"`);
    await handler(payload);
  }
}
