import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { BridgeApprovalStatus } from '../antigravity/antigravity.types';

@Entity('bridge_approvals')
export class BridgeApproval {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 16 })
  code!: string;

  @Index()
  @Column({ type: 'uuid' })
  userId!: string;

  @Index()
  @Column({ type: 'uuid' })
  jobId!: string;

  @Column({ type: 'varchar', length: 100 })
  toolName!: string;

  @Column({ type: 'text' })
  actionPreview!: string;

  @Column({ type: 'varchar', length: 20 })
  status!: BridgeApprovalStatus;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  consumedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
