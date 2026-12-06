import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { AppConfig } from '../../config/app.config';
import { IntegrationService } from '../integration/integration.service';
import {
  CredentialPayload,
  RevocationListener,
} from '../integration/integration.types';

export interface ActiveLease {
  leaseId: string;
  userId: string;
  integrationId: string;
  accessToken: string;
  endpoint?: string;
  expiresAt: number;
}

/**
 * Issues short-lived (<= 1h), single-user, single-integration credential leases (AT-12).
 * Refresh tokens stay in the encrypted vault and are never returned to n8n.
 */
@Injectable()
export class CredentialLeaseService implements RevocationListener {
  private readonly leases = new Map<string, ActiveLease>();

  constructor(private readonly integrations: IntegrationService) {}

  async issueLease(
    userId: string,
    integrationId: string,
    ttlSeconds = AppConfig.controlPlane.leaseTtlSeconds,
  ): Promise<{
    leaseId: string;
    accessToken: string;
    endpoint?: string;
    expiresAt: string;
  }> {
    const owned = await this.integrations.isOwnedBy(integrationId, userId);
    if (!owned) {
      throw new NotFoundException('Integration not found');
    }
    const creds = await this.integrations.getCredentials(integrationId);
    const accessToken = this.extractLeasableToken(creds);
    const boundedTtl = Math.max(1, Math.min(3600, ttlSeconds));
    const expiresAt = Date.now() + boundedTtl * 1000;
    const leaseId = `lease_${randomBytes(16).toString('hex')}`;
    const endpoint =
      typeof creds.endpoint === 'string' ? creds.endpoint : undefined;

    this.leases.set(leaseId, {
      leaseId,
      userId,
      integrationId,
      accessToken,
      endpoint,
      expiresAt,
    });

    return {
      leaseId,
      accessToken,
      endpoint,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  verifyLease(
    leaseId: string,
    userId: string,
    integrationId: string,
  ): ActiveLease {
    const lease = this.leases.get(leaseId);
    if (!lease || lease.expiresAt <= Date.now()) {
      this.leases.delete(leaseId);
      throw new UnauthorizedException('Lease expired or unknown');
    }
    if (lease.userId !== userId || lease.integrationId !== integrationId) {
      throw new ForbiddenException('Lease scope mismatch');
    }
    return lease;
  }

  async onIntegrationRevoked(
    integrationId: string,
    userId: string,
  ): Promise<void> {
    for (const [id, lease] of this.leases) {
      if (lease.integrationId === integrationId && lease.userId === userId) {
        this.leases.delete(id);
      }
    }
  }

  /** Never returns refreshToken; extracts bearer/access token for leased use only. */
  private extractLeasableToken(creds: CredentialPayload): string {
    const token =
      (typeof creds.accessToken === 'string' && creds.accessToken) ||
      (typeof creds.token === 'string' && creds.token) ||
      (typeof creds.bearerToken === 'string' && creds.bearerToken) ||
      (typeof creds.apiKey === 'string' && creds.apiKey);
    if (!token) {
      throw new ForbiddenException('Integration has no leasable access token');
    }
    return token;
  }
}
