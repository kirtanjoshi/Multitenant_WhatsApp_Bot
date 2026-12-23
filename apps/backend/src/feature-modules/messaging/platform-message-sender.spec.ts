import { MessagingAdapter } from './messaging.types';
import { PlatformMessageSender } from './platform-message-sender';
import { TelegramBot } from './telegram-bot';

describe('PlatformMessageSender', () => {
  it('routes a telegram-prefixed id to the Telegram bot with the raw id', async () => {
    const waha = { sendText: jest.fn() } as unknown as MessagingAdapter;
    const telegram = {
      sendText: jest.fn().mockResolvedValue({ providerMessageId: '1' }),
    } as unknown as TelegramBot;
    const sender = new PlatformMessageSender(waha, telegram);

    await sender.sendText('telegram:123', 'hi');

    expect(telegram.sendText).toHaveBeenCalledWith('123', 'hi', undefined);
    expect(waha.sendText).not.toHaveBeenCalled();
  });

  it('routes a WAHA id to the WAHA adapter unchanged', async () => {
    const waha = {
      sendText: jest.fn().mockResolvedValue(undefined),
    } as unknown as MessagingAdapter;
    const telegram = { sendText: jest.fn() } as unknown as TelegramBot;
    const sender = new PlatformMessageSender(waha, telegram);

    await sender.sendText('111@lid', 'hi');

    expect(waha.sendText).toHaveBeenCalledWith('111@lid', 'hi');
    expect(telegram.sendText).not.toHaveBeenCalled();
  });
});
