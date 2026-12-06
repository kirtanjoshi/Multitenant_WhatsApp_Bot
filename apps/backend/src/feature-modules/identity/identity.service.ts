import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomInt } from 'crypto';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { LinkCode } from './entities/link-code.entity';
import { User } from './entities/user.entity';
import { WhatsAppIdentity } from './entities/whatsapp-identity.entity';

export const LINK_CODE_TTL_MS = 10 * 60 * 1000;
// No 0/O/1/I/L: the code is typed by hand into WhatsApp.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 10;
const MAX_SENDER_ID_LENGTH = 128;

const hashCode = (code: string) =>
  createHash('sha256').update(code.trim().toUpperCase()).digest('hex');

/**
 * Public interface for other modules (webhook ingress):
 *   resolveUserBySender(senderId): Promise<User | null>
 *     Returns the platform user bound to this opaque sender id, or null when the
 *     sender is unknown, unverified or the user is disabled. Callers MUST treat
 *     null as unauthorised (AT-01) and must not reveal why.
 *   linkSender(senderId, code): consumes a one-time code and binds the sender.
 *   createLinkCode(userId): trusted/admin path only.
 * Callers of linkSender must rate-limit failed attempts per sender.
 */
@Injectable()
export class IdentityService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(WhatsAppIdentity)
    private readonly identities: Repository<WhatsAppIdentity>,
    @InjectRepository(LinkCode) private readonly codes: Repository<LinkCode>,
  ) {}

  createUser(displayName: string): Promise<User> {
    return this.users.save(
      this.users.create({ displayName, status: 'active' }),
    );
  }

  async listUsersWithIdentities(): Promise<
    Array<{
      id: string;
      displayName: string;
      status: string;
      senderIds: string[];
      createdAt: Date;
    }>
  > {
    const [allUsers, allIdentities] = await Promise.all([
      this.users.find(),
      this.identities.find(),
    ]);
    const byUser = new Map<string, string[]>();
    for (const ident of allIdentities) {
      const list = byUser.get(ident.userId) ?? [];
      list.push(ident.senderId);
      byUser.set(ident.userId, list);
    }
    return allUsers.map((u) => ({
      id: u.id,
      displayName: u.displayName,
      status: u.status,
      senderIds: byUser.get(u.id) ?? [],
      createdAt: u.createdAt,
    }));
  }

  /** Returns the plaintext code once; only its hash is persisted. */
  async createLinkCode(
    userId: string,
  ): Promise<{ code: string; expiresAt: Date }> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.status !== 'active') throw new NotFoundException();

    const code = Array.from(
      { length: CODE_LENGTH },
      () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
    ).join('');
    const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);
    await this.codes.save(
      this.codes.create({ userId, codeHash: hashCode(code), expiresAt }),
    );
    return { code, expiresAt };
  }

  async linkSender(senderId: string, code: string): Promise<User> {
    const sender = senderId?.trim();
    if (!sender || sender.length > MAX_SENDER_ID_LENGTH) {
      throw new BadRequestException('Invalid sender id');
    }
    const userId = await this.consumeCode(code);
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user || user.status !== 'active') throw new NotFoundException();

    const existing = await this.identities.findOne({
      where: { senderId: sender },
    });
    if (existing && existing.userId !== userId) {
      throw new ConflictException('Sender already linked');
    }
    await this.identities.save(
      this.identities.create({
        ...existing,
        userId,
        senderId: sender,
        verifiedAt: new Date(),
      }),
    );
    return user;
  }

  async resolveUserBySender(senderId: string): Promise<User | null> {
    if (!senderId) return null;
    const identity = await this.identities.findOne({
      where: { senderId },
      relations: { user: true },
    });
    if (!identity?.verifiedAt || identity.user?.status !== 'active') {
      return null;
    }
    return identity.user;
  }

  /** The conditional UPDATE is the atomic single-use gate: one winner, ever. */
  private async consumeCode(code: string): Promise<string> {
    const codeHash = hashCode(code ?? '');
    const { affected } = await this.codes.update(
      { codeHash, consumedAt: IsNull(), expiresAt: MoreThan(new Date()) },
      { consumedAt: new Date() },
    );
    const row = affected
      ? await this.codes.findOne({ where: { codeHash } })
      : null;
    if (!row) throw new BadRequestException('Invalid or expired code');
    return row.userId;
  }
}
