import { Module } from '@nestjs/common';
import { AutomationModule } from '../automation/automation.module';
import { ControlPlaneModule } from '../control-plane/control-plane.module';
import { ProductivityModule } from '../productivity/productivity.module';
import { BridgeHubService } from './bridge-hub.service';
import {
  BridgeWorkerController,
  CodingBridgeController,
  InternalBridgeController,
} from './coding-bridge.controller';
import { ProjectRegistryService } from './project-registry.service';

@Module({
  imports: [ControlPlaneModule, ProductivityModule, AutomationModule],
  controllers: [
    CodingBridgeController,
    BridgeWorkerController,
    InternalBridgeController,
  ],
  providers: [ProjectRegistryService, BridgeHubService],
  exports: [ProjectRegistryService, BridgeHubService],
})
export class CodingBridgeModule {}
