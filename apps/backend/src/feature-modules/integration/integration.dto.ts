import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
  Length,
} from 'class-validator';
import { Integration } from './entities/integration.entity';
import { IntegrationType } from './integration.types';

export class CreateIntegrationDto {
  @IsEnum(IntegrationType)
  type: IntegrationType;

  @IsString()
  @Length(1, 100)
  friendlyName: string;

  /** Accepted once, stored encrypted, never returned. */
  @IsObject()
  credentials: Record<string, unknown>;
}

export class UpdateIntegrationDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  friendlyName?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  allowedTools?: string[];
}

/** The only shape ever sent to clients: no credentialRef, no secrets. */
export interface IntegrationView {
  id: string;
  type: IntegrationType;
  friendlyName: string;
  enabled: boolean;
  allowedTools: string[];
  createdAt: Date;
  updatedAt: Date;
}

export function toIntegrationView(entity: Integration): IntegrationView {
  return {
    id: entity.id,
    type: entity.type,
    friendlyName: entity.friendlyName,
    enabled: entity.enabled,
    allowedTools: entity.allowedTools,
    createdAt: entity.createdAt,
    updatedAt: entity.updatedAt,
  };
}
