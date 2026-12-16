import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../identity/entities/user.entity';

export interface ContextTurn {
  role: 'user' | 'assistant';
  /** Short, sanitized text; never secrets or link codes. */
  text: string;
}

/** Short-term memory for one user's conversation (PRD 06). Context is never authorization. */
@Entity('conversation_contexts')
@Index(['userId', 'conversationId'], { unique: true })
export class ConversationContext {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid' })
  userId!: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user?: User;

  @Column({ type: 'varchar', length: 100 })
  conversationId!: string;

  /** A hint only: re-checked against the user's active integrations on every use. */
  @Column({ type: 'varchar', length: 100, nullable: true })
  selectedIntegrationId!: string | null;

  @Column({ type: 'uuid', nullable: true })
  selectedProjectId!: string | null;

  @Column({ type: 'varchar', length: 120, nullable: true })
  selectedConversationId!: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  recentTurns!: ContextTurn[];

  @Index()
  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
