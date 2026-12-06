import { ZenithClient, ZenithError } from './zenith.client';

describe('ZenithClient', () => {
  const client = new ZenithClient();
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    jest.spyOn(client['logger'], 'log').mockImplementation();
  });

  it('returns transformed text and logs usage without the prompt', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ transformed_text: 'short' }),
    });
    await expect(
      client.transformText('u1', 'secret text', 'summarize'),
    ).resolves.toEqual({
      text: 'short',
    });
    const logged = String((client['logger'].log as jest.Mock).mock.calls[0][0]);
    expect(logged).toContain('"ok":true');
    expect(logged).not.toContain('secret text');
    expect(fetchMock.mock.calls[0][0]).toContain('/transform-text/');
  });

  it('maps an aborted request to a timeout error', async () => {
    const timeout = new Error('timed out');
    timeout.name = 'TimeoutError';
    fetchMock.mockRejectedValue(timeout);
    await expect(client.transformText('u1', 't', 'i')).rejects.toMatchObject({
      kind: 'timeout',
    });
  });

  it('maps a non-2xx response to an http error', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 502 });
    const result = client.transformText('u1', 't', 'i');
    await expect(result).rejects.toBeInstanceOf(ZenithError);
    await expect(result).rejects.toMatchObject({ kind: 'http', status: 502 });
  });
});
