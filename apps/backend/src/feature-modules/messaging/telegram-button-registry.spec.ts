import { TelegramButtonRegistry } from './telegram-button-registry';

describe('TelegramButtonRegistry', () => {
  it('resolves a registered token for its own chat', () => {
    const registry = new TelegramButtonRegistry();
    const token = registry.registerButton('42', '/status');
    expect(registry.resolveButton(token, '42')).toBe('/status');
  });

  it('returns null for another chat', () => {
    const registry = new TelegramButtonRegistry();
    const token = registry.registerButton('42', '/status');
    expect(registry.resolveButton(token, '99')).toBeNull();
  });

  it('returns null for an unknown token', () => {
    const registry = new TelegramButtonRegistry();
    expect(registry.resolveButton('nope', '42')).toBeNull();
  });

  it('returns null for an expired token', () => {
    jest.useFakeTimers();
    try {
      const registry = new TelegramButtonRegistry();
      const token = registry.registerButton('42', '/status');
      jest.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
      expect(registry.resolveButton(token, '42')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
