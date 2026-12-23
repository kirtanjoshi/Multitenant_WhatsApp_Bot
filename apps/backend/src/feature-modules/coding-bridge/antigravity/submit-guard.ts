import { ConflictException } from '@nestjs/common';
import { platformOf } from '../../routing/routing.types';
import { BridgeJob } from '../entities/bridge-job.entity';
import { findActiveUserJob } from './antigravity-bridge.helpers';

/** Sync check-and-reserve: concurrent prompts from both platforms can't both pass the active-job check. */
// ponytail: in-process lock only; more than one backend instance needs a DB-level guard
// (e.g. a partial unique index on active jobs, or an advisory lock).
export class SubmitGuard {
  private readonly held = new Set<string>();

  acquire(
    jobs: Iterable<BridgeJob>,
    userId: string,
    project: { id: string; name: string },
    conversationId: string | null | undefined,
  ): () => void {
    const active = findActiveUserJob(jobs, userId, project.id, conversationId);
    if (active) {
      const origin = active.replyChatId
        ? ` It was started from ${platformOf(active.replyChatId)}.`
        : '';
      throw new ConflictException(
        `A job is already ${active.status} on "${project.name}". Send /stop to cancel it first.${origin}`,
      );
    }
    const key = `${userId}:${project.id}`;
    if (this.held.has(key)) {
      throw new ConflictException(
        `Another prompt for "${project.name}" is being submitted. Try again in a moment.`,
      );
    }
    this.held.add(key);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.held.delete(key);
    };
  }
}
