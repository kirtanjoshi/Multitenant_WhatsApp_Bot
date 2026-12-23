import { Inject, Injectable, Optional } from '@nestjs/common';
import { ZenithError } from '../../integrations/zenith/zenith.client';
import { AuditService } from '../automation/audit/audit.service';
import { ReplyButtons } from '../automation/outbound/message-sender';
import { OutboundMessageService } from '../automation/outbound/outbound-message.service';
import { AntigravityCommandHandler } from '../coding-bridge/antigravity/antigravity-command.handler';
import { InboundHandler, InboundMessage } from '../messaging/messaging.types';
import {
  AntigravityCommand,
  clarificationReply,
  Command,
  integrationsReply,
  isAntigravityCommand,
  parseCommand,
  Replies,
  resolveTarget,
  selectedReply,
  statusReply,
  suggestionReply,
} from './commands';
import { ConversationContext } from './conversation-context.entity';
import {
  ContextChange,
  ConversationContextService,
} from './conversation-context.service';
import { IntentInterpreter } from './intent-interpreter';
import { LinkFlowService } from './link-flow.service';
import {
  correlationOf,
  INTEGRATION_LOOKUP,
  IntegrationLookup,
  platformOf,
  replyKey,
} from './routing.types';

interface Routed {
  reply: string;
  outcome: string;
  buttons?: ReplyButtons;
  contextChange?: Omit<ContextChange, 'turns'>;
}

/** Bound as INBOUND_HANDLER: deterministic commands first, Zenith only to interpret free text. */
@Injectable()
export class InboundRouter implements InboundHandler {
  constructor(
    private readonly contexts: ConversationContextService,
    @Inject(INTEGRATION_LOOKUP)
    private readonly integrations: IntegrationLookup,
    private readonly interpreter: IntentInterpreter,
    private readonly outbound: OutboundMessageService,
    private readonly audit: AuditService,
    private readonly linkFlow: LinkFlowService,
    @Optional() private readonly antigravity?: AntigravityCommandHandler,
  ) {}

  handleLinkAttempt(message: InboundMessage): Promise<void> {
    return this.linkFlow.handle(message);
  }

  async handle(message: InboundMessage, user: { id: string }): Promise<void> {
    const command = parseCommand(message.text);
    const { reply, outcome, buttons, contextChange } = await this.route(
      command,
      message,
      user.id,
    );
    // action only: never the message text
    await this.audit.record({
      userId: user.id,
      actor: `${platformOf(message.senderId)}_user`,
      action: 'routing.message',
      target: command.kind,
      decision: 'allow',
      outcome,
      correlationId: correlationOf(message),
    });
    await this.outbound.enqueue({
      userId: user.id,
      recipientSenderId: message.chatId,
      text: reply,
      idempotencyKey: replyKey(message),
      buttons,
    });
    // reset leaves nothing behind; link text may hold a code
    if (command.kind === 'reset' || command.kind === 'link') return;
    await this.contexts.update(user.id, message.chatId, {
      ...contextChange,
      turns: [
        { role: 'user', text: message.text },
        { role: 'assistant', text: reply },
      ],
    });
  }

  private async route(
    command: Command,
    message: InboundMessage,
    userId: string,
  ): Promise<Routed> {
    if (isAntigravityCommand(command)) {
      return this.routeAntigravity(command, message, userId);
    }
    switch (command.kind) {
      case 'help':
        return {
          reply: Replies.help,
          outcome: 'replied',
          buttons: [
            [
              { text: 'Projects', command: '/projects' },
              { text: 'Status', command: '/status' },
            ],
          ],
        };
      case 'link':
        return { reply: Replies.alreadyLinked, outcome: 'replied' };
      case 'reset':
        await this.contexts.reset(userId, message.chatId);
        return { reply: Replies.reset, outcome: 'context_cleared' };
      case 'integrations': {
        const active = await this.integrations.listActiveForUser(userId);
        return { reply: integrationsReply(active), outcome: 'replied' };
      }
      case 'status':
        return this.status(userId, message.chatId);
      case 'use':
        return this.select(userId, message.chatId, command.name);
      case 'free':
        return this.routeFreeText(userId, message);
    }
  }

  private async routeAntigravity(
    command: AntigravityCommand,
    message: InboundMessage,
    userId: string,
  ): Promise<Routed> {
    if (!this.antigravity) {
      return {
        reply: 'Antigravity bridge is not available.',
        outcome: 'unavailable',
      };
    }
    const context = await this.contexts.find(userId, message.chatId);
    return this.antigravity.handleCommand(command, message, userId, {
      selectedProjectId: context?.selectedProjectId ?? null,
      selectedConversationId: context?.selectedConversationId ?? null,
    });
  }

  private async routeFreeText(
    userId: string,
    message: InboundMessage,
  ): Promise<Routed> {
    if (this.antigravity) {
      const quick = await this.antigravity.tryQuickApproval(
        userId,
        message.chatId,
        message.text,
      );
      if (quick) return quick;
    }
    const context = await this.contexts.find(userId, message.chatId);
    if (this.antigravity && context?.selectedProjectId) {
      return this.antigravity.handlePrompt(
        userId,
        message.chatId,
        context.selectedProjectId,
        message.text,
        {
          inboundMessageId: message.providerMessageId,
          correlationId: correlationOf(message),
        },
      );
    }
    return this.interpret(userId, message, context);
  }

  private async status(userId: string, chatId: string): Promise<Routed> {
    const [active, context] = await Promise.all([
      this.integrations.listActiveForUser(userId),
      this.contexts.find(userId, chatId),
    ]);
    const target = resolveTarget(active, context?.selectedIntegrationId);
    const selected = target && target !== 'ambiguous' ? target : undefined;
    return { reply: statusReply(active.length, selected), outcome: 'replied' };
  }

  private async select(
    userId: string,
    chatId: string,
    name: string,
  ): Promise<Routed> {
    const active = await this.integrations.listActiveForUser(userId);
    const match = active.find((i) => i.friendlyName.toLowerCase() === name);
    if (!match) {
      const reply = active.length
        ? clarificationReply(active)
        : Replies.noIntegrations;
      return { reply, outcome: 'clarification' };
    }
    await this.contexts.update(userId, chatId, {
      selectedIntegrationId: match.id,
    });
    return { reply: selectedReply(match), outcome: 'selected' };
  }

  private async interpret(
    userId: string,
    message: InboundMessage,
    existingContext?: ConversationContext | null,
  ): Promise<Routed> {
    const active = await this.integrations.listActiveForUser(userId);
    const context =
      existingContext !== undefined
        ? existingContext
        : await this.contexts.find(userId, message.chatId);
    const target = resolveTarget(active, context?.selectedIntegrationId);
    if (target === 'ambiguous') {
      return { reply: clarificationReply(active), outcome: 'clarification' };
    }
    try {
      const command = await this.interpreter.suggest(userId, {
        message: message.text,
        recentTurns: context?.recentTurns ?? [],
        integrationType: target?.type,
      });
      return command
        ? { reply: suggestionReply(command), outcome: 'suggested' }
        : { reply: Replies.notUnderstood, outcome: 'refused' };
    } catch (err) {
      if (!(err instanceof ZenithError)) throw err;
      return { reply: Replies.aiUnavailable, outcome: 'zenith_error' };
    }
  }
}
