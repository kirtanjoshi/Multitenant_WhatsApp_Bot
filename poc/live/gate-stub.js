// LIVE variant of poc/n8n-flow/gate-stub.js: allowlist read from allowlist.txt on every request (one sender id per line),
// decisions appended to out/gate.log as JSON lines (sender id only, NEVER message text).
// Control-plane gate stub: POST /internal/gate {rawBodyBase64, headers} -> {allow:false} | {allow:true,userId,correlationId,replyKey,...}
// HMAC logic copied from poc/waha/webhook-echo.js. In-memory state only (ponytail: prod = Redis/DB).
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const MAX_EVENT_AGE_MS = 5 * 60 * 1000;
const ALLOWLIST = path.join(__dirname, 'allowlist.txt');
const LOG = path.join(__dirname, 'out', 'gate.log');
const allowed = () => { try { return new Set(fs.readFileSync(ALLOWLIST, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))); } catch { return new Set(); } };
function record(d, from) { try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, JSON.stringify({ t: new Date().toISOString(), d, from }) + '\n'); } catch (e) { console.error('log write failed', e.message); } }

function verifyHmac(raw, sigHex, key) {
  if (!sigHex || !key) return false;
  const expected = crypto.createHmac('sha512', key).update(raw).digest();
  const given = Buffer.from(String(sigHex), 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function start({ port, bearerToken, hmacKey, host = '0.0.0.0' }) {
  const seen = new Set();
  const log = []; // decisions only, no bodies

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let curFrom; // per-request; set once the body is verified
      const drop = (reason) => { log.push(reason); record(reason, curFrom); res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"allow":false}'); };
      if (req.method !== 'POST' || req.url !== '/internal/gate') return res.writeHead(404).end();
      const auth = Buffer.from(req.headers.authorization || '');
      const want = Buffer.from(`Bearer ${bearerToken}`);
      if (auth.length !== want.length || !crypto.timingSafeEqual(auth, want)) return res.writeHead(401).end();
      let input;
      try { input = JSON.parse(Buffer.concat(chunks)); } catch { return res.writeHead(400).end(); }

      const raw = Buffer.from(String(input.rawBodyBase64 || ''), 'base64');
      const headers = Object.fromEntries(Object.entries(input.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
      if (!verifyHmac(raw, headers['x-webhook-hmac'], hmacKey)) return drop('bad-hmac');
      let evt;
      try { evt = JSON.parse(raw); } catch { return drop('bad-json'); }

      const p = evt.payload || {};
      curFrom = typeof p.from === 'string' ? p.from : undefined;
      if (evt.event !== 'message') return drop('not-message');
      if (typeof evt.timestamp !== 'number' || Date.now() - evt.timestamp > MAX_EVENT_AGE_MS) return drop('stale');
      if (!p.id || !p.from || p.fromMe) return drop('self-or-malformed');
      if (!/@(c\.us|lid)$/.test(p.from)) return drop('not-dm'); // groups, broadcast, newsletters
      if (typeof p.body !== 'string' || !p.body.trim()) return drop('no-text');
      if (!allowed().has(p.from)) return drop('unknown-sender');
      const userId = `user_${p.from.replace(/\W/g, '_')}`;
      if (seen.has(p.id)) return drop('duplicate'); // checked last so unknown senders never poison the table
      seen.add(p.id);

      log.push('allow'); record('allow', p.from);
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        allow: true, userId, correlationId: crypto.randomUUID(), replyKey: `reply:${p.id}`,
        // Fields taken from the VERIFIED body so n8n never parses the untrusted raw body itself.
        session: evt.session, chatId: p.from, messageId: p.id, text: p.body,
      }));
    });
  });
  return new Promise((r) => server.listen(port, host, () => r({ server, log })));
}

module.exports = { start };
if (require.main === module) start({ port: 4101, bearerToken: process.env.GATE_TOKEN, hmacKey: process.env.HMAC_KEY }).then(() => console.log('gate-stub :4101'));
