import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ReplyButtons } from './message-sender';

export type OutboundStatus = 'pending' | 'sent' | 'failed' | 'unknown';

@Entity('outbound_messages')
export class OutboundMessage {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 100 })
  recipientSenderId!: string;

  @Column({ type: 'text' })
  text!: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 200 })
  idempotencyKey!: string;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status!: OutboundStatus;

  @Column({ type: 'varchar', length: 200, nullable: true })
  providerMessageId!: string | null;

  @Column({ type: 'int', default: 0 })
  attempts!: number;

  @Column({ type: 'jsonb', nullable: true })
  buttons!: ReplyButtons | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;
}
