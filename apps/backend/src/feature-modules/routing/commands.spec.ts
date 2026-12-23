import { parseCommand } from './commands';

describe('parseCommand (WHATSAPP-55)', () => {
  it('maps /start and /help to help', () => {
    expect(parseCommand('/start')).toEqual({ kind: 'help' });
    expect(parseCommand('/help')).toEqual({ kind: 'help' });
  });

  it('treats /reject as an alias of /deny, uppercasing the code', () => {
    expect(parseCommand('/reject')).toEqual({
      kind: 'ag_deny',
      code: undefined,
    });
    expect(parseCommand('/reject a1b2c3')).toEqual({
      kind: 'ag_deny',
      code: 'A1B2C3',
    });
    expect(parseCommand('/deny a1b2c3')).toEqual(
      parseCommand('/reject a1b2c3'),
    );
  });
});
