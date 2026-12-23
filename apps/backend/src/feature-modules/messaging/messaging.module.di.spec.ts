import { Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MESSAGE_SENDER } from '../automation/outbound/message-sender';
import { MessagingModule } from './messaging.module';
import { InboundHandler, SenderResolver } from './messaging.types';

/** Stands in for IdentityService: SenderResolver has no further dependencies in the real cycle. */
@Injectable()
class StubSenderResolver implements SenderResolver {
  async resolveUserBySender(): Promise<{ id: string } | null> {
    return null;
  }
}

/**
 * Stands in for InboundRouter (RoutingModule), which depends on OutboundMessageService
 * (AutomationModule), which depends on MESSAGE_SENDER. Injecting MESSAGE_SENDER directly here
 * reproduces that edge without pulling in the real Automation/Routing modules.
 */
@Injectable()
class StubInboundHandler implements InboundHandler {
  constructor(@Inject(MESSAGE_SENDER) private readonly sender: unknown) {}

  async handle(): Promise<void> {
    void this.sender;
  }
}

/** MessagingModule.register's senderResolver/inboundHandler must be importable, not just providable. */
@Module({
  providers: [StubSenderResolver, StubInboundHandler],
  exports: [StubSenderResolver, StubInboundHandler],
})
class StubRoutingModule {}

describe('MessagingModule DI graph', () => {
  it('compiles without a circular dependency between Telegram and the outbound sender', async () => {
    // Telegram disabled (no bot token set): keeps TelegramBot/TelegramPoller inert in this test.
    const moduleRef = await Test.createTestingModule({
      imports: [
        MessagingModule.register({
          imports: [StubRoutingModule],
          senderResolver: StubSenderResolver,
          inboundHandler: StubInboundHandler,
        }),
      ],
    }).compile();

    expect(moduleRef).toBeDefined();
  });
});
