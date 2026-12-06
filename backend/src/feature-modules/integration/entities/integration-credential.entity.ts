import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Integration } from './integration.entity';

/** AES-256-GCM encrypted credential blob, one per integration. */
@Entity('integration_credentials')
export class IntegrationCredential {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'uuid' })
  integrationId: string;

  @OneToOne(() => Integration, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'integrationId' })
  integration: Integration;

  @Column({ type: 'varchar', length: 64 })
  keyId: string;

  @Column({ type: 'varchar', length: 32 })
  iv: string;

  @Column({ type: 'varchar', length: 32 })
  tag: string;

  @Column({ type: 'text' })
  ciphertext: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
