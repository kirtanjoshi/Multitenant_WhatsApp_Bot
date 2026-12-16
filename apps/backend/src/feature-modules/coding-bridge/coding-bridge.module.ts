import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AutomationModule } from '../automation/automation.module';
import { ControlPlaneModule } from '../control-plane/control-plane.module';
import { ProductivityModule } from '../productivity/productivity.module';
import { AntigravityApprovalService } from './antigravity/antigravity-approval.service';
import { AntigravityBridgeService } from './antigravity/antigravity-bridge.service';
import { AntigravityCommandHandler } from './antigravity/antigravity-command.handler';
import { AntigravityHooksController } from './antigravity/antigravity-hooks.controller';
import { AntigravityIdeAdapter } from './antigravity/antigravity-ide.adapter';
import { CdpClient } from './antigravity/cdp-client';
import { BridgeHubService } from './bridge-hub.service';
import {
  BridgeWorkerController,
  CodingBridgeController,
  InternalBridgeController,
} from './coding-bridge.controller';
import { BridgeApproval } from './entities/bridge-approval.entity';
import { BridgeJob } from './entities/bridge-job.entity';
import { BridgeProject } from './entities/bridge-project.entity';
import { ProjectRegistryService } from './project-registry.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([BridgeProject, BridgeJob, BridgeApproval]),
    forwardRef(() => ControlPlaneModule),
    ProductivityModule,
    AutomationModule,
  ],
  controllers: [
    CodingBridgeController,
    BridgeWorkerController,
    InternalBridgeController,
    AntigravityHooksController,
  ],
  providers: [
    ProjectRegistryService,
    BridgeHubService,
    CdpClient,
    AntigravityIdeAdapter,
    AntigravityApprovalService,
    AntigravityBridgeService,
    AntigravityCommandHandler,
  ],
  exports: [
    ProjectRegistryService,
    BridgeHubService,
    AntigravityBridgeService,
    AntigravityCommandHandler,
  ],
})
export class CodingBridgeModule {}
