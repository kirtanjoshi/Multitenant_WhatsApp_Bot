import { GrammyError, HttpError } from 'grammy';
import { AmbiguousSendError } from '../automation/outbound/ambiguous-send.error';
import { TelegramBot } from './telegram-bot';

describe('TelegramBot.sendText', () => {
  function botWithStub(sendMessage: jest.Mock) {
    const bot = new TelegramBot();
    (bot as unknown as { bot: unknown }).bot = {
      api: { sendMessage },
    };
    return bot;
  }

  it('splits a long text into chunks of at most 4096 chars and returns the last message id', async () => {
    const text = 'a'.repeat(9000);
    const sendMessage = jest
      .fn()
      .mockResolvedValueOnce({ message_id: 1 })
      .mockResolvedValueOnce({ message_id: 2 })
      .mockResolvedValueOnce({ message_id: 3 });
    const bot = botWithStub(sendMessage);

    const result = await bot.sendText('123', text);

    expect(sendMessage).toHaveBeenCalledTimes(3);
    for (const [, chunk] of sendMessage.mock.calls) {
      expect((chunk as string).length).toBeLessThanOrEqual(4096);
    }
    expect(result).toEqual({ providerMessageId: '3' });
  });

  it('maps a network HttpError to AmbiguousSendError', async () => {
    const sendMessage = jest
      .fn()
      .mockRejectedValue(
        new HttpError('network down', new Error('ECONNRESET')),
      );
    const bot = botWithStub(sendMessage);

    await expect(bot.sendText('123', 'hi')).rejects.toBeInstanceOf(
      AmbiguousSendError,
    );
  });

  it('maps a failure on a later chunk to AmbiguousSendError (no retry of partial delivery)', async () => {
    const sendMessage = jest
      .fn()
      .mockResolvedValueOnce({ message_id: 1 })
      .mockRejectedValueOnce(
        new GrammyError(
          'Bad Request',
          { ok: false, error_code: 400, description: 'Bad Request' },
          'sendMessage',
          {},
        ),
      );
    const bot = botWithStub(sendMessage);

    await expect(bot.sendText('123', 'a'.repeat(9000))).rejects.toBeInstanceOf(
      AmbiguousSendError,
    );
  });

  it('rethrows a GrammyError on the first chunk as-is', async () => {
    const error = new GrammyError(
      'Bad Request',
      { ok: false, error_code: 400, description: 'Bad Request' },
      'sendMessage',
      {},
    );
    const sendMessage = jest.fn().mockRejectedValue(error);
    const bot = botWithStub(sendMessage);

    await expect(bot.sendText('123', 'hi')).rejects.toBe(error);
  });

  it('throws when the bot is not configured', async () => {
    const bot = new TelegramBot();
    await expect(bot.sendText('123', 'hi')).rejects.toThrow(
      'Telegram is not configured',
    );
  });

  it('attaches the inline keyboard to the last chunk only, with tokens resolving to their commands', async () => {
    const sendMessage = jest
      .fn()
      .mockResolvedValueOnce({ message_id: 1 })
      .mockResolvedValueOnce({ message_id: 2 });
    const bot = botWithStub(sendMessage);
    const buttons = [
      [
        { text: 'Projects', command: '/projects' },
        { text: 'Status', command: '/status' },
      ],
    ];

    await bot.sendText('42', 'a'.repeat(4500), buttons);

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[0][2]?.reply_markup).toBeUndefined();
    const keyboard =
      sendMessage.mock.calls[1][2]?.reply_markup?.inline_keyboard;
    expect(keyboard).toHaveLength(1);
    expect(keyboard[0]).toHaveLength(2);
    const [projectsBtn, statusBtn] = keyboard[0];
    expect(projectsBtn.text).toBe('Projects');
    expect(bot.buttons.resolveButton(projectsBtn.callback_data, '42')).toBe(
      '/projects',
    );
    expect(bot.buttons.resolveButton(statusBtn.callback_data, '42')).toBe(
      '/status',
    );
  });

  it('falls back to a plain resend on a Markdown parse error', async () => {
    const parseError = new GrammyError(
      "Bad Request: can't parse entities",
      {
        ok: false,
        error_code: 400,
        description: "Bad Request: can't parse entities: unmatched '*'",
      },
      'sendMessage',
      {},
    );
    const sendMessage = jest
      .fn()
      .mockRejectedValueOnce(parseError)
      .mockResolvedValueOnce({ message_id: 7 });
    const bot = botWithStub(sendMessage);

    const result = await bot.sendText('42', '*oops');

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls[0][2]?.parse_mode).toBe('Markdown');
    expect(sendMessage.mock.calls[1][2]?.parse_mode).toBeUndefined();
    expect(result).toEqual({ providerMessageId: '7' });
  });

  it('sends chunks containing underscores as plain text so identifiers survive', async () => {
    const sendMessage = jest.fn().mockResolvedValue({ message_id: 8 });
    const bot = botWithStub(sendMessage);

    await bot.sendText('42', 'Renamed *my_var_name* in config_loader.ts');

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0][2]?.parse_mode).toBeUndefined();
  });

  it('rethrows any other first-chunk GrammyError without a plain resend', async () => {
    const error = new GrammyError(
      'Forbidden',
      { ok: false, error_code: 403, description: 'Forbidden: bot was blocked' },
      'sendMessage',
      {},
    );
    const sendMessage = jest.fn().mockRejectedValue(error);
    const bot = botWithStub(sendMessage);

    await expect(bot.sendText('42', 'hi')).rejects.toBe(error);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});
