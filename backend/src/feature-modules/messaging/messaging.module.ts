import {
  DynamicModule,
  Logger,
  Module,
  ModuleMetadata,
  Type,
} from '@nestjs/common';
import { MESSAGE_SENDER } from '../automation/outbound/message-sender';
import { createDedupStore } from './dedup.store';
import {
  DEDUP_STORE,
  INBOUND_HANDLER,
  InboundHandler,
  MESSAGING_ADAPTER,
  SENDER_RESOLVER,
  SenderResolver,
} from './messaging.types';
import { WahaAdapter } from './waha.adapter';
import { WahaMessageSender } from './waha-message-sender';
import { WahaWebhookController } from './waha-webhook.controller';

/** Placeholder until the router exists: logs ids only, never message text. */
const noopInboundHandler: InboundHandler = {
  async handle(message, user) {
    new Logger('InboundHandler').log(
      `message ${message.providerMessageId} for user ${user.id}`,
    );
  },
};

export interface MessagingModuleOptions {
  /** Modules that export the sender resolver's class (e.g. IdentityModule). */
  imports: NonNullable<ModuleMetadata['imports']>;
  /** Class implementing SenderResolver, e.g. IdentityService. */
  senderResolver: Type<SenderResolver>;
}

@Module({})
export class MessagingModule {
  static register({
    imports,
    senderResolver,
  }: MessagingModuleOptions): DynamicModule {
    return {
      module: MessagingModule,
      // global so AutomationModule can resolve MESSAGE_SENDER without importing this module
      global: true,
      imports,
      controllers: [WahaWebhookController],
      providers: [
        WahaAdapter,
        { provide: MESSAGING_ADAPTER, useExisting: WahaAdapter },
        { provide: MESSAGE_SENDER, useClass: WahaMessageSender },
        { provide: DEDUP_STORE, useFactory: createDedupStore },
        { provide: SENDER_RESOLVER, useExisting: senderResolver },
        { provide: INBOUND_HANDLER, useValue: noopInboundHandler },
      ],
      exports: [MESSAGING_ADAPTER, MESSAGE_SENDER],
    };
  }
}
