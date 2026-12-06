export type JobStatus =
  | 'accepted'
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'unknown';

const TRANSITIONS: Record<JobStatus, JobStatus[]> = {
  accepted: ['queued', 'cancelled', 'failed'],
  queued: ['running', 'cancelled', 'expired'],
  running: ['succeeded', 'failed', 'cancelled', 'unknown'],
  failed: ['queued'], // retry
  unknown: ['succeeded', 'failed'], // resolved after reconciliation
  succeeded: [],
  cancelled: [],
  expired: [],
};

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return TRANSITIONS[from].includes(to);
}
