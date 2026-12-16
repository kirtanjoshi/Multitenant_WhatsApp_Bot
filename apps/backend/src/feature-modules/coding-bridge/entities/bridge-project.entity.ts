import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('bridge_projects')
@Index(['userId', 'name'], { unique: true })
export class BridgeProject {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Index()
  @Column({ type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 80 })
  name!: string;

  @Column({ type: 'varchar', length: 500 })
  rootPath!: string;

  @Column({ type: 'varchar', length: 20, default: 'antigravity' })
  runner!: 'antigravity' | 'claude';

  @Column({ type: 'varchar', length: 120, nullable: true })
  antigravityProjectId!: string | null;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt!: Date;
}
