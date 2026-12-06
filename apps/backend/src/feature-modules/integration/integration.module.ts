import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfig } from '../../config/app.config';
import { AutomationModule } from '../automation/automation.module';
import {
  CredentialCipher,
  INTEGRATION_KEYRING,
} from './credential-cipher.service';
import { IntegrationCredential } from './entities/integration-credential.entity';
import { Integration } from './entities/integration.entity';
import { IntegrationController } from './integration.controller';
import { IntegrationService } from './integration.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Integration, IntegrationCredential]),
    AutomationModule,
  ],
  controllers: [IntegrationController],
  providers: [
    { provide: INTEGRATION_KEYRING, useValue: AppConfig.integration },
    CredentialCipher,
    IntegrationService,
  ],
  exports: [IntegrationService, CredentialCipher],
})
export class IntegrationModule {}
