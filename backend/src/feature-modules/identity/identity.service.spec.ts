import { BadRequestException, ConflictException } from '@nestjs/common';
import { FakeRepository } from './fake-repository';
import { IdentityService } from './identity.service';

/** Tokens are the repositories by position; cast keeps the fake out of prod types. */
function setup() {
  const users = new FakeRepository<Record<string, unknown>>();
  const identities = new FakeRepository<Record<string, unknown>>();
  const codes = new FakeRepository<Record<string, unknown>>();
  // identities.findOne(relations) is emulated by joining users in the fake
  const originalFindOne = identities.findOne.bind(identities);
  identities.findOne = async (options) => {
    const row = await originalFindOne(options);
    return row
      ? { ...row, user: users.rows.find((u) => u.id === row.userId) }
      : null;
  };
  const service = new IdentityService(
    users as never,
    identities as never,
    codes as never,
  );
  return { service, users, identities, codes };
}

async function userWithCode() {
  const ctx = setup();
  const user = await ctx.service.createUser('Asha');
  const { code } = await ctx.service.createLinkCode(user.id);
  return { ...ctx, user, code };
}

describe('IdentityService', () => {
  it('stores only a hash of the link code', async () => {
    const { codes, code } = await userWithCode();
    expect(JSON.stringify(codes.rows)).not.toContain(code);
  });

  it('links a sender once; the code is single-use', async () => {
    const { service, user, code } = await userWithCode();
    await service.linkSender('9779812345678@lid', code);
    await expect(service.linkSender('other@c.us', code)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const resolved = await service.resolveUserBySender('9779812345678@lid');
    expect(resolved?.id).toBe(user.id);
  });

  it('accepts @c.us ids too', async () => {
    const { service, user, code } = await userWithCode();
    await service.linkSender('9779812345678@c.us', code);
    expect((await service.resolveUserBySender('9779812345678@c.us'))?.id).toBe(
      user.id,
    );
  });

  it('rejects an expired code', async () => {
    const { service, codes, code } = await userWithCode();
    codes.rows[0].expiresAt = new Date(Date.now() - 1000);
    await expect(service.linkSender('a@lid', code)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects a wrong code', async () => {
    const { service } = await userWithCode();
    await expect(
      service.linkSender('a@lid', 'WRONGCODE1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses to rebind a sender that belongs to another user', async () => {
    const { service, user, code } = await userWithCode();
    await service.linkSender('shared@lid', code);
    const other = await service.createUser('Bo');
    const { code: otherCode } = await service.createLinkCode(other.id);
    await expect(
      service.linkSender('shared@lid', otherCode),
    ).rejects.toBeInstanceOf(ConflictException);
    expect((await service.resolveUserBySender('shared@lid'))?.id).toBe(user.id);
  });

  it('returns null for unknown senders', async () => {
    const { service } = await userWithCode();
    await expect(service.resolveUserBySender('nobody@lid')).resolves.toBeNull();
    await expect(service.resolveUserBySender('')).resolves.toBeNull();
  });

  it('returns null for unverified identities', async () => {
    const { service, identities, user } = await userWithCode();
    identities.rows.push({
      id: 'x',
      userId: user.id,
      senderId: 'u@lid',
      verifiedAt: null,
    });
    await expect(service.resolveUserBySender('u@lid')).resolves.toBeNull();
  });

  it('returns null once the user is disabled', async () => {
    const { service, users, code } = await userWithCode();
    await service.linkSender('d@lid', code);
    users.rows[0].status = 'disabled';
    await expect(service.resolveUserBySender('d@lid')).resolves.toBeNull();
  });
});
