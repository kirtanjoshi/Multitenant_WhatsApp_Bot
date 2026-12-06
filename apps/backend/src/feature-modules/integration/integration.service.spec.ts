import { NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { UserContext } from '../../core/context/user-context';
import { FakeRepository } from '../identity/fake-repository';
import { CredentialCipher, KeyRing } from './credential-cipher.service';
import { toIntegrationView } from './integration.dto';
import { IntegrationService } from './integration.service';
import { IntegrationType, RevocationListener } from './integration.types';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const SECRET = 'sk-test-super-secret-value';
const ring = (): KeyRing => ({
  keys: { k1: randomBytes(32), k2: randomBytes(32) },
  currentKeyId: 'k1',
});

function setup(listeners: RevocationListener[] = [], keyRing = ring()) {
  const integrations = new FakeRepository<Record<string, unknown>>();
  const credentials = new FakeRepository<Record<string, unknown>>();
  const auditRows: unknown[] = [];
  let current = USER_A;
  const context = { getUserId: () => current } as unknown as UserContext;
  const audit = { record: async (row: unknown) => auditRows.push(row) };
  const cipher = new CredentialCipher(keyRing);
  const service = new IntegrationService(
    integrations as never,
    credentials as never,
    context,
    cipher,
    audit as never,
    listeners,
  );
  return {
    service,
    cipher,
    integrations,
    credentials,
    auditRows,
    as: (userId: string) => (current = userId),
  };
}

const connect = (s: IntegrationService, name = 'Gmail') =>
  s.connect(IntegrationType.Mcp, name, { token: SECRET });

describe('CredentialCipher', () => {
  const binding = { integrationId: 'i1', userId: 'u1' };

  it('round-trips and never stores plaintext', () => {
    const cipher = new CredentialCipher(ring());
    const sealed = cipher.encrypt({ token: SECRET }, binding);
    expect(JSON.stringify(sealed)).not.toContain(SECRET);
    expect(cipher.decrypt(sealed, binding)).toEqual({ token: SECRET });
  });

  it('fails for a different user or integration (AAD)', () => {
    const cipher = new CredentialCipher(ring());
    const sealed = cipher.encrypt({ token: SECRET }, binding);
    expect(() =>
      cipher.decrypt(sealed, { ...binding, userId: 'u2' }),
    ).toThrow();
    expect(() =>
      cipher.decrypt(sealed, { ...binding, integrationId: 'i2' }),
    ).toThrow();
  });

  it('decrypts with an old key after rotation and re-encrypts to the new one', () => {
    const keyRing = ring();
    const sealed = new CredentialCipher(keyRing).encrypt({ a: 1 }, binding);
    const rotated = new CredentialCipher({ ...keyRing, currentKeyId: 'k2' });
    expect(rotated.decrypt(sealed, binding)).toEqual({ a: 1 });
    const fresh = rotated.reencrypt(sealed, binding);
    expect(fresh.keyId).toBe('k2');
    expect(rotated.decrypt(fresh, binding)).toEqual({ a: 1 });
  });
});

describe('IntegrationService', () => {
  it('stores credentials encrypted and returns them only via getCredentials', async () => {
    const { service, credentials, integrations } = await setupConnected();
    expect(JSON.stringify(credentials.rows)).not.toContain(SECRET);
    expect(JSON.stringify(integrations.rows)).not.toContain(SECRET);
    const id = integrations.rows[0].id as string;
    expect(await service.getCredentials(id)).toEqual({ token: SECRET });
  });

  it('leaks no secret in views or audit metadata', async () => {
    const { service, integrations, auditRows } = await setupConnected();
    const id = integrations.rows[0].id as string;
    await service.modify(id, { enabled: false });
    await service.revoke(id);
    const view = toIntegrationView(integrations.rows[0] as never);
    expect(JSON.stringify(view)).not.toContain(SECRET);
    expect(JSON.stringify(view)).not.toContain('credentialRef');
    expect(JSON.stringify(auditRows)).not.toContain(SECRET);
    expect(auditRows).toHaveLength(3);
  });

  it('treats another user as not found for get, update and revoke', async () => {
    const { service, integrations, as } = await setupConnected();
    const id = integrations.rows[0].id as string;
    as(USER_B);
    await expect(service.findOne(id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.modify(id, { enabled: false })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.revoke(id)).rejects.toBeInstanceOf(NotFoundException);
    expect(await service.isOwnedBy(id, USER_B)).toBe(false);
    expect(await service.isOwnedBy(id, USER_A)).toBe(true);
  });

  it('rejects tools outside the integration namespace', async () => {
    const { service, integrations } = await setupConnected();
    const id = integrations.rows[0].id as string;
    await expect(
      service.modify(id, { allowedTools: ['other.read'] }),
    ).rejects.toThrow();
    const ok = await service.modify(id, { allowedTools: [`${id}.read`] });
    expect(ok.allowedTools).toEqual([`${id}.read`]);
  });

  it('revocation wipes the credential, notifies listeners and blocks use', async () => {
    const listener = {
      onIntegrationRevoked: jest.fn().mockResolvedValue(undefined),
    };
    const { service, integrations, credentials } = await setupConnected([
      listener,
    ]);
    const id = integrations.rows[0].id as string;
    await service.revoke(id);
    expect(listener.onIntegrationRevoked).toHaveBeenCalledWith(id, USER_A);
    expect(credentials.rows).toHaveLength(0);
    await expect(service.getCredentials(id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(await service.isOwnedBy(id, USER_A)).toBe(false);
    await expect(service.findOne(id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses credentials while disabled', async () => {
    const { service, integrations } = await setupConnected();
    const id = integrations.rows[0].id as string;
    await service.modify(id, { enabled: false });
    await expect(service.getCredentials(id)).rejects.toThrow('disabled');
  });

  it('rejects a duplicate friendly name for the same user only', async () => {
    const { service, as } = await setupConnected();
    await expect(connect(service)).rejects.toThrow('Name already in use');
    as(USER_B);
    await expect(connect(service)).resolves.toBeDefined();
  });
});

async function setupConnected(listeners: RevocationListener[] = []) {
  const ctx = setup(listeners);
  await connect(ctx.service);
  return ctx;
}
