import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { IsNull, Repository } from 'typeorm';
import { BaseService } from '../../base/base.service';
import { IntegrationOwnership } from '../../core/context/integration-ownership';
import { UserContext } from '../../core/context/user-context';
import { AuditService } from '../automation/audit/audit.service';
import { CredentialCipher } from './credential-cipher.service';
import { IntegrationCredential } from './entities/integration-credential.entity';
import { Integration } from './entities/integration.entity';
import {
  CredentialPayload,
  IntegrationType,
  REVOCATION_LISTENER,
  RevocationListener,
} from './integration.types';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface UpdateIntegrationInput {
  friendlyName?: string;
  enabled?: boolean;
  allowedTools?: string[];
}

@Injectable()
export class IntegrationService
  extends BaseService<Integration>
  implements IntegrationOwnership
{
  private readonly listeners: RevocationListener[];

  constructor(
    @InjectRepository(Integration) repository: Repository<Integration>,
    @InjectRepository(IntegrationCredential)
    private readonly credentials: Repository<IntegrationCredential>,
    userContext: UserContext,
    private readonly cipher: CredentialCipher,
    private readonly audit: AuditService,
    @Optional()
    @Inject(REVOCATION_LISTENER)
    listeners?: RevocationListener | RevocationListener[],
  ) {
    super(repository, userContext);
    this.listeners = ([] as RevocationListener[]).concat(listeners ?? []);
  }

  async connect(
    type: IntegrationType,
    friendlyName: string,
    secrets: CredentialPayload,
  ): Promise<Integration> {
    await this.assertNameFree(friendlyName);
    const id = randomUUID();
    const credentialRef = randomUUID();
    const sealed = this.cipher.encrypt(secrets, {
      integrationId: id,
      userId: this.userId,
    });
    const integration = await this.repository.save(
      this.repository.create({
        id,
        userId: this.userId,
        type,
        friendlyName,
        enabled: true,
        allowedTools: [],
        credentialRef,
        revokedAt: null,
      }),
    );
    try {
      await this.credentials.save(
        this.credentials.create({
          id: credentialRef,
          integrationId: id,
          ...sealed,
        }),
      );
    } catch (error) {
      await this.repository.delete({ id, userId: this.userId });
      throw error;
    }
    await this.record('integration.created', integration, { type });
    return integration;
  }

  override findAll(): Promise<Integration[]> {
    return this.repository.find({
      where: { userId: this.userId, revokedAt: IsNull() },
    });
  }

  override async findOne(id: string): Promise<Integration> {
    if (!UUID.test(id)) throw new NotFoundException();
    const found = await this.repository.findOne({
      where: { id, userId: this.userId, revokedAt: IsNull() },
    });
    if (!found) throw new NotFoundException();
    return found;
  }

  async modify(
    id: string,
    input: UpdateIntegrationInput,
  ): Promise<Integration> {
    const current = await this.findOne(id);
    const changes: UpdateIntegrationInput = {};
    if (
      input.friendlyName !== undefined &&
      input.friendlyName !== current.friendlyName
    ) {
      await this.assertNameFree(input.friendlyName);
      changes.friendlyName = input.friendlyName;
    }
    if (input.enabled !== undefined) changes.enabled = input.enabled;
    if (input.allowedTools !== undefined) {
      this.assertNamespaced(id, input.allowedTools);
      changes.allowedTools = [...new Set(input.allowedTools)];
    }
    const updated = await this.update(id, changes);
    await this.record('integration.updated', updated, {
      fields: Object.keys(changes),
    });
    return updated;
  }

  /** Wipes the credential, blocks new calls, then tells listeners (pending approvals). */
  async revoke(id: string): Promise<void> {
    const integration = await this.findOne(id);
    await this.credentials.delete({ integrationId: id });
    await this.repository.update(
      { id, userId: this.userId },
      {
        revokedAt: new Date(),
        enabled: false,
        credentialRef: null,
        allowedTools: [],
      },
    );
    await Promise.all(
      this.listeners.map((l) => l.onIntegrationRevoked(id, integration.userId)),
    );
    await this.record('integration.revoked', integration, {});
  }

  async isOwnedBy(integrationId: string, userId: string): Promise<boolean> {
    if (!UUID.test(integrationId) || !UUID.test(userId)) return false;
    const found = await this.repository.findOne({
      where: { id: integrationId, userId, revokedAt: IsNull() },
    });
    return found !== null;
  }

  /** Internal control-plane lookup without HTTP UserContext: returns active integration for userId. */
  async findActiveForUser(
    integrationId: string,
    userId: string,
  ): Promise<Integration | null> {
    if (!UUID.test(integrationId) || !UUID.test(userId)) return null;
    return this.repository.findOne({
      where: { id: integrationId, userId, enabled: true, revokedAt: IsNull() },
    });
  }

  /** Lists all active MCP integrations belonging to userId (server-side only). */
  async listActiveMcpForUser(userId: string): Promise<Integration[]> {
    if (!UUID.test(userId)) return [];
    return this.repository.find({
      where: {
        userId,
        type: IntegrationType.Mcp,
        enabled: true,
        revokedAt: IsNull(),
      },
    });
  }

  /** Server-side only (never expose over HTTP): decrypted secrets for an active integration. */
  async getCredentials(integrationId: string): Promise<CredentialPayload> {
    if (!UUID.test(integrationId)) throw new NotFoundException();
    const integration = await this.repository.findOne({
      where: { id: integrationId, revokedAt: IsNull() },
    });
    if (!integration?.credentialRef) throw new NotFoundException();
    if (!integration.enabled)
      throw new ForbiddenException('Integration disabled');
    const sealed = await this.credentials.findOne({
      where: { id: integration.credentialRef },
    });
    if (!sealed) throw new NotFoundException();
    return this.cipher.decrypt(sealed, {
      integrationId,
      userId: integration.userId,
    });
  }

  private async assertNameFree(friendlyName: string): Promise<void> {
    const clash = await this.repository.findOne({
      where: { userId: this.userId, friendlyName, revokedAt: IsNull() },
    });
    if (clash) throw new ConflictException('Name already in use');
  }

  private assertNamespaced(id: string, tools: string[]): void {
    if (
      !tools.every(
        (tool) => tool.startsWith(`${id}.`) && tool.length > id.length + 1,
      )
    ) {
      throw new BadRequestException(`Tools must be named ${id}.<tool>`);
    }
  }

  private record(
    action: string,
    integration: Integration,
    metadata: Record<string, unknown>,
  ) {
    return this.audit.record({
      userId: integration.userId,
      actor: `user:${integration.userId}`,
      action,
      target: `integration:${integration.id}`,
      decision: 'allow',
      outcome: 'success',
      metadata: { friendlyName: integration.friendlyName, ...metadata },
    });
  }
}
