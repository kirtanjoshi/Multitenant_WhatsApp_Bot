import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { IntegrationType } from '../integration.types';

/** A user's connected tool source. Secrets live only in IntegrationCredential. */
@Entity('integrations')
@Index(['userId', 'friendlyName'], {
  unique: true,
  where: '"revokedAt" IS NULL',
})
export class Integration {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 20 })
  type: IntegrationType;

  @Column({ type: 'varchar', length: 100 })
  friendlyName: string;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  /** Namespaced as <integrationId>.<tool>. */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  allowedTools: string[];

  /** Id of the IntegrationCredential row; null once revoked. */
  @Column({ type: 'uuid', nullable: true })
  credentialRef: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt: Date | null;
}
