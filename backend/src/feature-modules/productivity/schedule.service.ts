import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export interface UserSchedule {
  id: string;
  userId: string;
  chatId: string;
  integrationId: string;
  action: string;
  args: Record<string, unknown>;
  intervalMinutes: number;
  timezone: string;
  enabled: boolean;
  nextRunAt: number;
}

/**
 * Per-user schedule registry for recurring sprint summaries and opt-in alerts (WHATSAPP-24, FR-08).
 * n8n's Schedule Trigger polls GET /internal/schedules/due and fans out per user.
 */
@Injectable()
export class ScheduleService {
  private readonly schedules = new Map<string, UserSchedule>();

  create(input: {
    userId: string;
    chatId: string;
    integrationId: string;
    action: string;
    args?: Record<string, unknown>;
    intervalMinutes: number;
    timezone?: string;
    nextRunAt?: number;
  }): UserSchedule {
    const schedule: UserSchedule = {
      id: randomUUID(),
      userId: input.userId,
      chatId: input.chatId,
      integrationId: input.integrationId,
      action: input.action,
      args: input.args ?? {},
      intervalMinutes: Math.max(1, input.intervalMinutes),
      timezone: input.timezone ?? 'UTC',
      enabled: true,
      nextRunAt: input.nextRunAt ?? Date.now() + input.intervalMinutes * 60_000,
    };
    this.schedules.set(schedule.id, schedule);
    return schedule;
  }

  listForUser(userId: string): UserSchedule[] {
    return [...this.schedules.values()].filter((s) => s.userId === userId);
  }

  disable(userId: string, scheduleId: string): UserSchedule {
    const found = this.schedules.get(scheduleId);
    if (!found || found.userId !== userId) {
      throw new NotFoundException('Schedule not found');
    }
    found.enabled = false;
    return found;
  }

  /** Claims due schedules and advances nextRunAt so concurrent ticks never double-fire. */
  claimDue(now = Date.now()): UserSchedule[] {
    const due: UserSchedule[] = [];
    for (const s of this.schedules.values()) {
      if (s.enabled && s.nextRunAt <= now) {
        due.push({ ...s });
        s.nextRunAt = now + s.intervalMinutes * 60_000;
      }
    }
    return due;
  }
}
