import { Injectable } from '@nestjs/common';

export interface UsageEntry {
  calls: number;
  estimatedTokens: number;
  lastCallAt: string;
}

/** Tracks per-user AI/Zenith call counts for quotas and cost visibility. */
@Injectable()
export class UsageTrackerService {
  private readonly counters = new Map<string, UsageEntry>();

  record(userId: string, estimatedTokens = 0): UsageEntry {
    const current = this.counters.get(userId) ?? {
      calls: 0,
      estimatedTokens: 0,
      lastCallAt: new Date(0).toISOString(),
    };
    const next: UsageEntry = {
      calls: current.calls + 1,
      estimatedTokens: current.estimatedTokens + Math.max(0, estimatedTokens),
      lastCallAt: new Date().toISOString(),
    };
    this.counters.set(userId, next);
    return next;
  }

  get(userId: string): UsageEntry {
    return (
      this.counters.get(userId) ?? {
        calls: 0,
        estimatedTokens: 0,
        lastCallAt: new Date(0).toISOString(),
      }
    );
  }
}
