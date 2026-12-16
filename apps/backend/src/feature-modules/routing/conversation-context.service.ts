import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, MoreThan, Repository } from 'typeorm';
import {
  ContextTurn,
  ConversationContext,
} from './conversation-context.entity';

export const CONTEXT_TTL_MS = 7 * 86_400_000;
export const MAX_TURNS = 10;
export const MAX_TURN_LENGTH = 200;
const UNIQUE_VIOLATION = '23505';

/** Control characters out, whitespace collapsed, length capped. */
export const sanitizeTurnText = (text: string) =>
  text
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TURN_LENGTH);

export interface ContextChange {
  turns?: ContextTurn[];
  /** undefined keeps the current selection; null clears it. */
  selectedIntegrationId?: string | null;
  /** undefined keeps the current selection; null clears it. */
  selectedProjectId?: string | null;
  /** undefined keeps the current selection; null clears it. */
  selectedConversationId?: string | null;
}

/** Every query is scoped by userId, so contexts of different users can never mix. */
@Injectable()
export class ConversationContextService {
  constructor(
    @InjectRepository(ConversationContext)
    private readonly repo: Repository<ConversationContext>,
  ) {}

  /** The live (non-expired) context, or null. */
  find(
    userId: string,
    conversationId: string,
  ): Promise<ConversationContext | null> {
    return this.repo.findOne({
      where: { userId, conversationId, expiresAt: MoreThan(new Date()) },
    });
  }

  /** Appends turns (capped) and/or changes the selection; every write extends expiry by 7 days. */
  async update(
    userId: string,
    conversationId: string,
    change: ContextChange,
    retried = false,
  ): Promise<ConversationContext> {
    const existing = await this.repo.findOne({
      where: { userId, conversationId },
    });
    const live = existing && existing.expiresAt > new Date() ? existing : null;
    const row = existing ?? this.repo.create({ userId, conversationId });
    const turns = (change.turns ?? []).map((turn) => ({
      role: turn.role,
      text: sanitizeTurnText(turn.text),
    }));
    row.recentTurns = [...(live?.recentTurns ?? []), ...turns].slice(
      -MAX_TURNS,
    );
    row.selectedIntegrationId =
      change.selectedIntegrationId !== undefined
        ? change.selectedIntegrationId
        : (live?.selectedIntegrationId ?? null);
    row.selectedProjectId =
      change.selectedProjectId !== undefined
        ? change.selectedProjectId
        : (live?.selectedProjectId ?? null);
    row.selectedConversationId =
      change.selectedConversationId !== undefined
        ? change.selectedConversationId
        : (live?.selectedConversationId ?? null);
    row.expiresAt = new Date(Date.now() + CONTEXT_TTL_MS);
    try {
      return await this.repo.save(row);
    } catch (err) {
      // a concurrent first message created the row: merge into it once
      if (retried || (err as { code?: string }).code !== UNIQUE_VIOLATION) {
        throw err;
      }
      return this.update(userId, conversationId, change, true);
    }
  }

  async reset(userId: string, conversationId: string): Promise<void> {
    await this.repo.delete({ userId, conversationId });
  }

  /** Deletes expired contexts of all users; returns how many were removed. */
  async purgeExpired(): Promise<number> {
    const { affected } = await this.repo.delete({
      expiresAt: LessThan(new Date()),
    });
    return affected ?? 0;
  }
}
