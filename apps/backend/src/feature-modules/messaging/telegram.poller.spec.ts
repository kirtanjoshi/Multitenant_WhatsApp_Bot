import type { CallbackQuery, Update } from 'grammy/types';
import { InboundPipeline } from './inbound-pipeline';
import { TelegramBot } from './telegram-bot';
import { TelegramButtonRegistry } from './telegram-button-registry';
import { TelegramPoller } from './telegram.poller';

const OWNER_ID = 999;
process.env.TELEGRAM_OWNER_USER_ID = String(OWNER_ID);

function pipelineStub() {
  return {
    process: jest.fn().mockResolvedValue(undefined),
  } as unknown as InboundPipeline;
}

function botStub(buttons = new TelegramButtonRegistry()) {
  return { buttons } as unknown as TelegramBot;
}

function stubAnswerCallback(poller: TelegramPoller) {
  const answerCallback = jest.fn().mockResolvedValue(undefined);
  (poller as unknown as { answerCallback: unknown }).answerCallback =
    answerCallback;
  return answerCallback;
}

function callbackQuery(overrides: Record<string, unknown> = {}): CallbackQuery {
  return {
    id: 'q1',
    chat_instance: 'ci',
    from: { id: OWNER_ID, is_bot: false, first_name: 'Owner' },
    message: { chat: { id: OWNER_ID, type: 'private', first_name: 'Owner' } },
    data: 'tok',
    ...overrides,
  } as unknown as CallbackQuery;
}

function textUpdate(overrides: Record<string, unknown> = {}): Update {
  return {
    update_id: 1,
    message: {
      message_id: 10,
      date: 1_700_000_000,
      chat: { id: OWNER_ID, type: 'private', first_name: 'Owner' },
      from: { id: OWNER_ID, is_bot: false, first_name: 'Owner' },
      text: 'hello',
      ...overrides,
    },
  } as unknown as Update;
}

describe('TelegramPoller.parseUpdate', () => {
  it('accepts the owner private text message', () => {
    const poller = new TelegramPoller(botStub(), pipelineStub());
    const result = poller.parseUpdate(textUpdate());
    expect(result).toEqual({
      provider: 'telegram',
      providerMessageId: '1',
      chatId: `telegram:${OWNER_ID}`,
      senderId: `telegram:${OWNER_ID}`,
      text: 'hello',
      timestamp: 1_700_000_000_000,
    });
  });

  it('rejects a different user id', () => {
    const poller = new TelegramPoller(botStub(), pipelineStub());
    const update = textUpdate({
      from: { id: 1, is_bot: false, first_name: 'Someone' },
      chat: { id: 1, type: 'private', first_name: 'Someone' },
    });
    expect(poller.parseUpdate(update)).toBeNull();
  });

  it.each(['group', 'supergroup'] as const)('rejects %s chats', (type) => {
    const poller = new TelegramPoller(botStub(), pipelineStub());
    const update = textUpdate({ chat: { id: OWNER_ID, type, title: 'Group' } });
    expect(poller.parseUpdate(update)).toBeNull();
  });

  it('rejects a bot sender', () => {
    const poller = new TelegramPoller(botStub(), pipelineStub());
    const update = textUpdate({
      from: { id: OWNER_ID, is_bot: true, first_name: 'Bot' },
    });
    expect(poller.parseUpdate(update)).toBeNull();
  });

  it('rejects missing or blank text', () => {
    const poller = new TelegramPoller(botStub(), pipelineStub());
    expect(poller.parseUpdate(textUpdate({ text: undefined }))).toBeNull();
    expect(poller.parseUpdate(textUpdate({ text: '   ' }))).toBeNull();
  });

  it('rejects a non-message update', () => {
    const poller = new TelegramPoller(botStub(), pipelineStub());
    expect(poller.parseUpdate({ update_id: 2 } as Update)).toBeNull();
  });

  it('returns null for everything when TELEGRAM_OWNER_USER_ID is unset', () => {
    const original = process.env.TELEGRAM_OWNER_USER_ID;
    delete process.env.TELEGRAM_OWNER_USER_ID;
    try {
      const poller = new TelegramPoller(botStub(), pipelineStub());
      expect(poller.parseUpdate(textUpdate())).toBeNull();
    } finally {
      process.env.TELEGRAM_OWNER_USER_ID = original;
    }
  });
});

describe('TelegramPoller.handleCallback', () => {
  it('answers before the pipeline call, and the pipeline receives the command with a cb: id', async () => {
    const buttons = new TelegramButtonRegistry();
    const token = buttons.registerButton(String(OWNER_ID), '/status');
    const pipeline = pipelineStub();
    const poller = new TelegramPoller(botStub(buttons), pipeline);
    const answerCallback = stubAnswerCallback(poller);
    const order: string[] = [];
    answerCallback.mockImplementation(async () => {
      order.push('answer');
    });
    (pipeline.process as jest.Mock).mockImplementation(async () => {
      order.push('pipeline');
    });

    await poller.handleCallback(callbackQuery({ data: token }));

    expect(order).toEqual(['answer', 'pipeline']);
    expect(answerCallback).toHaveBeenCalledWith('q1', undefined);
    expect(pipeline.process).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'telegram',
        providerMessageId: 'cb:q1',
        chatId: `telegram:${OWNER_ID}`,
        senderId: `telegram:${OWNER_ID}`,
        text: '/status',
      }),
    );
  });

  it('answers with the expired text and does not call the pipeline for an unknown token', async () => {
    const pipeline = pipelineStub();
    const poller = new TelegramPoller(botStub(), pipeline);
    const answerCallback = stubAnswerCallback(poller);

    await poller.handleCallback(callbackQuery({ data: 'gone' }));

    expect(answerCallback).toHaveBeenCalledWith('q1', {
      text: 'This button has expired. Send the command again.',
    });
    expect(pipeline.process).not.toHaveBeenCalled();
  });

  it('does not call the pipeline for a non-owner tap', async () => {
    const buttons = new TelegramButtonRegistry();
    const token = buttons.registerButton('1', '/status');
    const pipeline = pipelineStub();
    const poller = new TelegramPoller(botStub(buttons), pipeline);
    stubAnswerCallback(poller);

    await poller.handleCallback(
      callbackQuery({
        data: token,
        from: { id: 1, is_bot: false, first_name: 'Someone' },
        message: { chat: { id: 1, type: 'private', first_name: 'Someone' } },
      }),
    );

    expect(pipeline.process).not.toHaveBeenCalled();
  });

  it('does not call the pipeline for a group chat tap', async () => {
    const buttons = new TelegramButtonRegistry();
    const token = buttons.registerButton(String(OWNER_ID), '/status');
    const pipeline = pipelineStub();
    const poller = new TelegramPoller(botStub(buttons), pipeline);
    stubAnswerCallback(poller);

    await poller.handleCallback(
      callbackQuery({
        data: token,
        message: { chat: { id: OWNER_ID, type: 'group', title: 'G' } },
      }),
    );

    expect(pipeline.process).not.toHaveBeenCalled();
  });

  it('keeps processing when answerCallbackQuery itself fails', async () => {
    const buttons = new TelegramButtonRegistry();
    const token = buttons.registerButton(String(OWNER_ID), '/status');
    const pipeline = pipelineStub();
    const poller = new TelegramPoller(botStub(buttons), pipeline);
    const answerCallback = jest.fn().mockRejectedValue(new Error('too old'));
    (poller as unknown as { answerCallback: unknown }).answerCallback =
      answerCallback;

    await poller.handleCallback(callbackQuery({ data: token }));

    expect(pipeline.process).toHaveBeenCalledTimes(1);
  });
});
