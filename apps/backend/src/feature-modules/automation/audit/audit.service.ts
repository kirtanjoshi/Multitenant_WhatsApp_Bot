import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuditEvent } from './audit-event.entity';
import { redactRecord } from './audit.redaction';

export const AUDIT_RETENTION_DAYS = 30;

export interface AuditInput {
  userId: string | null;
  actor: string;
  action: string;
  target: string;
  decision: string;
  outcome: string;
  correlationId?: string | null;
  metadata?: Record<string, unknown>;
}

@Injectable()
export class AuditService {
  constructor(
    @InjectRepository(AuditEvent) private readonly repo: Repository<AuditEvent>,
  ) {}

  record(input: AuditInput): Promise<AuditEvent> {
    const expiresAt = new Date(Date.now() + AUDIT_RETENTION_DAYS * 86_400_000);
    return this.repo.save(
      this.repo.create({
        userId: input.userId,
        actor: input.actor,
        action: input.action,
        target: input.target,
        decision: input.decision,
        outcome: input.outcome,
        correlationId: input.correlationId ?? null,
        metadata: redactRecord(input.metadata),
        expiresAt,
      }),
    );
  }
}
