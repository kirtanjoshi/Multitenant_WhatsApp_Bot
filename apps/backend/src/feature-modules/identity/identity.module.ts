import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminGuard } from './admin.guard';
import { LinkCode } from './entities/link-code.entity';
import { User } from './entities/user.entity';
import { WhatsAppIdentity } from './entities/whatsapp-identity.entity';
import { IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, WhatsAppIdentity, LinkCode])],
  controllers: [IdentityController],
  providers: [IdentityService, AdminGuard],
  exports: [IdentityService],
})
export class IdentityModule {}
