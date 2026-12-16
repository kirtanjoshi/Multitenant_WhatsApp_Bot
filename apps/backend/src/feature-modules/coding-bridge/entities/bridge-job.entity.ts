import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { BridgeJobStatus } from '../antigravity/antigravity.types';

@Entity('bridge_jobs')
export class BridgeJob {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'uuid' })
  userId!: string;

  @Index()
  @Column({ type: 'uuid' })
  projectId!: string;

  @Column({ type: 'varchar', length: 80 })
  projectName!: string;

  @Column({ type: 'varchar', length: 500 })
  workingDir!: string;

  @Column({ type: 'varchar', length: 20 })
  runner!: 'antigravity' | 'claude';

  @Column({ type: 'varchar', length: 120, nullable: true })
  replyChatId!: string | null;

  @Index()
  @Column({ type: 'varchar', length: 120, nullable: true })
  conversationId!: string | null;

  @Column({ type: 'varchar', length: 200, nullable: true })
  inboundMessageId!: string | null;

  @Column({ type: 'text' })
  prompt!: string;

  @Column({ type: 'varchar', length: 30 })
  status!: BridgeJobStatus;

  @Column({ type: 'text', nullable: true })
  summary!: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  error!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
