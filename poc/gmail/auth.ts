// Authorization-code flow + PKCE (S256) with a loopback redirect. Stores refresh token only in .token.json (gitignored, mode 0600).
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { SCOPES, TOKEN_FILE, oauthClient } from './client.ts';

const PORT = Number(process.env.OAUTH_PORT ?? 53682);
const redirectUri = `http://127.0.0.1:${PORT}/callback`;
const client = oauthClient(redirectUri);
const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
const state = randomBytes(16).toString('hex');

const url = client.generateAuthUrl({
  access_type: 'offline', prompt: 'consent', scope: SCOPES, state,
  code_challenge: codeChallenge, code_challenge_method: 'S256' as never,
});

const server = createServer(async (req, res) => {
  const u = new URL(req.url ?? '/', redirectUri);
  if (u.pathname !== '/callback') { res.writeHead(404).end(); return; }
  try {
    if (u.searchParams.get('state') !== state) throw new Error('state mismatch');
    const code = u.searchParams.get('code');
    if (!code) throw new Error(`no code (${u.searchParams.get('error') ?? 'unknown'})`);
    const { tokens } = await client.getToken({ code, codeVerifier });
    if (!tokens.refresh_token) throw new Error('no refresh_token returned; revoke app access and retry');
    writeFileSync(TOKEN_FILE, JSON.stringify({ refresh_token: tokens.refresh_token, scope: tokens.scope }), { mode: 0o600 });
    res.end('Authorized. You can close this tab.');
    console.log('OK: refresh token saved to .token.json');
  } catch (e) {
    res.writeHead(400).end('Authorization failed.');
    console.error('FAILED:', (e as Error).message); // message only; never tokens
    process.exitCode = 1;
  } finally { server.close(); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`Open this URL in a browser:\n${url}`));
