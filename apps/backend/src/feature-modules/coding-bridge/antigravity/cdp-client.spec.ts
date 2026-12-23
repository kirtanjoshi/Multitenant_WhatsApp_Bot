import { CdpClient, normalizePathForMatch, uriToLocalPath } from './cdp-client';

describe('CdpClient & path helpers', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('decodes Windows and POSIX file URIs and normalizes paths', () => {
    expect(uriToLocalPath('file:///e%3A/Coding/NextInTech/Bot')).toBe(
      'e:\\Coding\\NextInTech\\Bot',
    );
    expect(uriToLocalPath('file:///workspace/bot')).toBe('/workspace/bot');
    expect(uriToLocalPath('https://example.com')).toBeNull();
    expect(normalizePathForMatch('E:\\Coding\\Bot\\')).toBe('e:/coding/bot');
  });

  it('discovers OOPIF extensionView windows, skips non-app targets, and resolves projects', async () => {
    const t = (
      id: string,
      type: string,
      url: string,
      title = 'Antigravity',
    ) => ({
      id,
      type,
      title,
      url,
      webSocketDebuggerUrl: `ws://127.0.0.1:9222/devtools/page/${id}`,
    });
    const extUrl =
      'http://localhost/chat?extensionView=true&workspaceUri=file%3A%2F%2F%2Fe%253A%2FCoding%2FNextInTech%2FBot';
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => [
        t('sw', 'service_worker', 'http://localhost/sw.js'),
        t('wb', 'page', 'vscode-file://vscode-app/workbench.html', 'Bot - AG'),
        t('ext', 'page', extUrl),
      ],
    })) as unknown as typeof fetch;
    const cdp = new CdpClient();
    const windows = await cdp.discoverWindows([9222]);
    expect(windows).toHaveLength(1);
    expect(windows[0].id).toBe('ext');
    expect(windows[0].workspacePath).toBe('e:\\Coding\\NextInTech\\Bot');
    expect(
      (await cdp.resolveWindowForProject('E:\\Coding\\NextInTech\\Bot', [9222]))
        .ok,
    ).toBe(true);
    expect(
      await cdp.resolveWindowForProject('E:\\Other\\Repo', [9222]),
    ).toEqual({ ok: false, reason: 'window_not_found', windows });
  });

  it('reports ide_offline when no CDP ports respond', async () => {
    global.fetch = jest.fn(async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    expect(
      await new CdpClient().resolveWindowForProject('/workspace/bot', [9222]),
    ).toEqual({ ok: false, reason: 'ide_offline', windows: [] });
  });
});
