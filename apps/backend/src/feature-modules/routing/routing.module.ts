import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ZenithModule } from '../../integrations/zenith/zenith.module';
import { AutomationModule } from '../automation/automation.module';
import { CodingBridgeModule } from '../coding-bridge/coding-bridge.module';
import { IdentityModule } from '../identity/identity.module';
import { ATTEMPT_LIMITER, createAttemptLimiter } from './attempt-limiter';
import { ConversationContext } from './conversation-context.entity';
import { ConversationContextService } from './conversation-context.service';
import { InboundRouter } from './inbound-router.service';
import { IntentInterpreter } from './intent-interpreter';
import { LinkFlowService } from './link-flow.service';
import { INTEGRATION_LOOKUP, noIntegrations } from './routing.types';

/** Exports InboundRouter, which the messaging module binds as its INBOUND_HANDLER. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ConversationContext]),
    IdentityModule,
    AutomationModule,
    ZenithModule,
    forwardRef(() => CodingBridgeModule),
  ],
  providers: [
    ConversationContextService,
    IntentInterpreter,
    LinkFlowService,
    InboundRouter,
    { provide: ATTEMPT_LIMITER, useFactory: createAttemptLimiter },
    // replace with the integration registry's implementation once it exists
    { provide: INTEGRATION_LOOKUP, useValue: noIntegrations },
  ],
  exports: [InboundRouter, ConversationContextService, ATTEMPT_LIMITER],
})
export class RoutingModule {}
