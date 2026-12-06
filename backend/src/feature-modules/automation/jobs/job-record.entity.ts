import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { JobStatus } from './job-status';

@Entity('job_records')
export class JobRecord {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 100 })
  integration!: string;

  @Column({ type: 'varchar', length: 100 })
  tool!: string;

  /** Redacted before storing. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  arguments!: Record<string, unknown>;

  @Index()
  @Column({ type: 'varchar', length: 20, default: 'accepted' })
  status!: JobStatus;

  @Column({ type: 'int', default: 0 })
  attempt!: number;

  @Index()
  @Column({ type: 'varchar', length: 100, nullable: true })
  correlationId!: string | null;

  @Column({ type: 'varchar', length: 300, nullable: true })
  error!: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  finishedAt!: Date | null;
}
