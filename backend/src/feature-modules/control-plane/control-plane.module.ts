import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { IdentityModule } from '../identity/identity.module';
import { RoutingModule } from '../routing/routing.module';
import { ContextTokenService } from './context-token.service';
import { ControlPlaneController } from './control-plane.controller';
import { GateService } from './gate.service';
import { InternalServiceGuard } from './internal-service.guard';
import { UsageTrackerService } from './usage-tracker.service';

@Module({
  imports: [IdentityModule, AutomationModule, RoutingModule],
  controllers: [ControlPlaneController],
  providers: [
    InternalServiceGuard,
    ContextTokenService,
    GateService,
    UsageTrackerService,
  ],
  exports: [InternalServiceGuard, ContextTokenService, GateService],
})
export class ControlPlaneModule {}
