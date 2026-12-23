import { DynamicModule, Module, ModuleMetadata, Type } from '@nestjs/common';
import { MESSAGE_SENDER } from '../automation/outbound/message-sender';
import { createDedupStore } from './dedup.store';
import { InboundPipeline } from './inbound-pipeline';
import {
  DEDUP_STORE,
  INBOUND_HANDLER,
  InboundHandler,
  MESSAGING_ADAPTER,
  SENDER_RESOLVER,
  SenderResolver,
} from './messaging.types';
import { PlatformMessageSender } from './platform-message-sender';
import { TelegramBot } from './telegram-bot';
import { TelegramPoller } from './telegram.poller';
import { WahaAdapter } from './waha.adapter';
import { WahaWebhookController } from './waha-webhook.controller';

export interface MessagingModuleOptions {
  /** Modules that export the sender resolver's and inbound handler's classes. */
  imports: NonNullable<ModuleMetadata['imports']>;
  /** Class implementing SenderResolver, e.g. IdentityService. */
  senderResolver: Type<SenderResolver>;
  /** Class implementing InboundHandler, e.g. InboundRouter. */
  inboundHandler: Type<InboundHandler>;
}

@Module({})
export class MessagingModule {
  static register({
    imports,
    senderResolver,
    inboundHandler,
  }: MessagingModuleOptions): DynamicModule {
    return {
      module: MessagingModule,
      // global so AutomationModule can resolve MESSAGE_SENDER without importing this module
      global: true,
      imports,
      controllers: [WahaWebhookController],
      providers: [
        WahaAdapter,
        TelegramBot,
        TelegramPoller,
        InboundPipeline,
        { provide: MESSAGING_ADAPTER, useExisting: WahaAdapter },
        { provide: MESSAGE_SENDER, useClass: PlatformMessageSender },
        { provide: DEDUP_STORE, useFactory: createDedupStore },
        { provide: SENDER_RESOLVER, useExisting: senderResolver },
        { provide: INBOUND_HANDLER, useExisting: inboundHandler },
      ],
      exports: [MESSAGING_ADAPTER, MESSAGE_SENDER, DEDUP_STORE, TelegramBot],
    };
  }
}
