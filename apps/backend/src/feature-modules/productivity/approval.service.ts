import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { AuditService } from '../automation/audit/audit.service';
import { RevocationListener } from '../integration/integration.types';

export const APPROVAL_TTL_MS = 10 * 60 * 1000;

export interface ApprovalRecord {
  code: string;
  userId: string;
  integrationId: string;
  action: string;
  preview: string;
  payload: unknown;
  payloadDigest: string;
  expiresAt: number;
  status: 'pending' | 'consumed' | 'revoked';
}

interface ExecutionGrant {
  userId: string;
  integrationId: string;
  action: string;
  payloadDigest: string;
  expiresAt: number;
}

function stableDigest(payload: unknown): string {
  const canonical = JSON.stringify(sortKeys(payload));
  return createHash('sha256').update(canonical).digest('hex');
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[k] = sortKeys((value as Record<string, unknown>)[k]);
    }
    return sorted;
  }
  return value;
}

/**
 * Single-use, digest-bound, 10-minute expiring approval engine (WHATSAPP-21, FR-04, AT-14).
 * Consuming a valid approval yields a single-use executionToken bound to the exact payload.
 */
@Injectable()
export class ApprovalService implements RevocationListener {
  private readonly records = new Map<string, ApprovalRecord>();
  private readonly grants = new Map<string, ExecutionGrant>();

  constructor(private readonly audit: AuditService) {}

  async create(input: {
    userId: string;
    correlationId: string;
    integrationId: string;
    action: string;
    preview: string;
    payload: unknown;
    ttlMs?: number;
  }): Promise<{ code: string; preview: string; expiresAt: string }> {
    const code = `A${randomBytes(3).toString('hex').toUpperCase()}`;
    const expiresAt = Date.now() + (input.ttlMs ?? APPROVAL_TTL_MS);
    const record: ApprovalRecord = {
      code,
      userId: input.userId,
      integrationId: input.integrationId,
      action: input.action,
      preview: input.preview,
      payload: input.payload,
      payloadDigest: stableDigest(input.payload),
      expiresAt,
      status: 'pending',
    };
    this.records.set(code, record);
    await this.audit.record({
      userId: input.userId,
      actor: 'approval_engine',
      action: 'approval.created',
      target: `integration:${input.integrationId}`,
      decision: 'allow',
      outcome: 'pending',
      correlationId: input.correlationId,
      metadata: { code, targetAction: input.action },
    });
    return {
      code,
      preview: record.preview,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  getPendingPayload(userId: string, code: string): unknown {
    const normalized = code.trim().toUpperCase();
    const record = this.records.get(normalized);
    if (!record || record.userId !== userId || record.status !== 'pending') {
      throw new NotFoundException('Pending approval not found');
    }
    if (record.expiresAt <= Date.now()) {
      record.status = 'revoked';
      throw new ForbiddenException('Approval expired');
    }
    return record.payload;
  }

  getLatestPending(userId: string): { code: string; payload: unknown } | null {
    let latest: ApprovalRecord | null = null;
    const now = Date.now();
    for (const r of this.records.values()) {
      if (r.userId !== userId || r.status !== 'pending') continue;
      if (r.expiresAt <= now) {
        r.status = 'revoked';
        continue;
      }
      if (!latest || r.expiresAt > latest.expiresAt) latest = r;
    }
    return latest ? { code: latest.code, payload: latest.payload } : null;
  }

  cancelLatestPending(userId: string): string | null {
    const latest = this.getLatestPending(userId);
    if (!latest) return null;
    const record = this.records.get(latest.code);
    if (record) record.status = 'revoked';
    return latest.code;
  }

  async consume(input: {
    userId: string;
    correlationId: string;
    code: string;
    payload: unknown;
  }): Promise<{ executionToken: string; action: string; integrationId: string }> {
    const normalized = input.code.trim().toUpperCase();
    const record = this.records.get(normalized);
    if (!record || record.userId !== input.userId) {
      throw new NotFoundException('Approval not found');
    }
    if (record.status !== 'pending') {
      throw new ForbiddenException(`Approval already ${record.status}`);
    }
    if (record.expiresAt <= Date.now()) {
      record.status = 'revoked';
      throw new ForbiddenException('Approval expired');
    }

    const expected = Buffer.from(record.payloadDigest, 'hex');
    const actual = Buffer.from(stableDigest(input.payload), 'hex');
    if (
      expected.length !== actual.length ||
      !timingSafeEqual(expected, actual)
    ) {
      throw new BadRequestException('Approval payload mismatch');
    }

    // Atomic single-use transition
    record.status = 'consumed';
    const executionToken = `exec_${randomBytes(18).toString('hex')}`;
    this.grants.set(executionToken, {
      userId: record.userId,
      integrationId: record.integrationId,
      action: record.action,
      payloadDigest: record.payloadDigest,
      expiresAt: Date.now() + 2 * 60 * 1000,
    });

    await this.audit.record({
      userId: input.userId,
      actor: 'approval_engine',
      action: 'approval.consumed',
      target: `integration:${record.integrationId}`,
      decision: 'allow',
      outcome: 'consumed',
      correlationId: input.correlationId,
      metadata: { code: normalized, targetAction: record.action },
    });

    return {
      executionToken,
      action: record.action,
      integrationId: record.integrationId,
    };
  }

  /** Single-use verification of an execution token bound to user + integration + action + payload. */
  verifyExecutionToken(
    executionToken: string,
    userId: string,
    integrationId: string,
    action: string,
    payload: unknown,
  ): boolean {
    const grant = this.grants.get(executionToken);
    if (!grant) return false;
    this.grants.delete(executionToken); // single-use
    if (grant.expiresAt <= Date.now()) return false;
    if (
      grant.userId !== userId ||
      grant.integrationId !== integrationId ||
      grant.action !== action
    ) {
      return false;
    }
    const expected = Buffer.from(grant.payloadDigest, 'hex');
    const actual = Buffer.from(stableDigest(payload), 'hex');
    return (
      expected.length === actual.length && timingSafeEqual(expected, actual)
    );
  }

  async onIntegrationRevoked(
    integrationId: string,
    userId: string,
  ): Promise<void> {
    for (const record of this.records.values()) {
      if (
        record.integrationId === integrationId &&
        record.userId === userId &&
        record.status === 'pending'
      ) {
        record.status = 'revoked';
      }
    }
    for (const [token, grant] of this.grants) {
      if (grant.integrationId === integrationId && grant.userId === userId) {
        this.grants.delete(token);
      }
    }
  }
}
