import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { ControlPlaneModule } from '../control-plane/control-plane.module';
import { IntegrationModule } from '../integration/integration.module';
import { ApprovalService } from './approval.service';
import { CredentialLeaseService } from './credential-lease.service';
import { IntegrationMcpController } from './integration-mcp.controller';
import { McpGatewayService } from './mcp-gateway.service';
import { PolicyService } from './policy.service';
import { ProductivityController } from './productivity.controller';
import { ScheduleService } from './schedule.service';

@Module({
  imports: [ControlPlaneModule, IntegrationModule, AutomationModule],
  controllers: [ProductivityController, IntegrationMcpController],
  providers: [
    PolicyService,
    CredentialLeaseService,
    ApprovalService,
    McpGatewayService,
    ScheduleService,
  ],
  exports: [
    PolicyService,
    CredentialLeaseService,
    ApprovalService,
    McpGatewayService,
    ScheduleService,
  ],
})
export class ProductivityModule {}
