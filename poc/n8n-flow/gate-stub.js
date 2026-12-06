// Control-plane gate stub: POST /internal/gate {rawBodyBase64, headers} -> {allow:false} | {allow:true,userId,correlationId,replyKey,...}
// HMAC logic copied from poc/waha/webhook-echo.js. In-memory state only (ponytail: prod = Redis/DB).
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');

const MAX_EVENT_AGE_MS = 5 * 60 * 1000;
const USERS = { '111@lid': 'user_alice', '222@lid': 'user_bob' }; // sender -> userId

function verifyHmac(raw, sigHex, key) {
  if (!sigHex || !key) return false;
  const expected = crypto.createHmac('sha512', key).update(raw).digest();
  const given = Buffer.from(String(sigHex), 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

function start({ port, bearerToken, hmacKey, host = '0.0.0.0' }) {
  const seen = new Set();
  const log = []; // decisions only, no bodies
  const drop = (res, reason) => { log.push(reason); res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"allow":false}'); };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/internal/gate') return res.writeHead(404).end();
      const auth = Buffer.from(req.headers.authorization || '');
      const want = Buffer.from(`Bearer ${bearerToken}`);
      if (auth.length !== want.length || !crypto.timingSafeEqual(auth, want)) return res.writeHead(401).end();
      let input;
      try { input = JSON.parse(Buffer.concat(chunks)); } catch { return res.writeHead(400).end(); }

      const raw = Buffer.from(String(input.rawBodyBase64 || ''), 'base64');
      const headers = Object.fromEntries(Object.entries(input.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
      if (!verifyHmac(raw, headers['x-webhook-hmac'], hmacKey)) return drop(res, 'bad-hmac');
      let evt;
      try { evt = JSON.parse(raw); } catch { return drop(res, 'bad-json'); }

      const p = evt.payload || {};
      if (evt.event !== 'message') return drop(res, 'not-message');
      if (typeof evt.timestamp !== 'number' || Date.now() - evt.timestamp > MAX_EVENT_AGE_MS) return drop(res, 'stale');
      if (!p.id || !p.from || p.fromMe) return drop(res, 'self-or-malformed');
      if (!/@(c\.us|lid)$/.test(p.from)) return drop(res, 'not-dm'); // groups, broadcast, newsletters
      if (typeof p.body !== 'string' || !p.body.trim()) return drop(res, 'no-text');
      const userId = USERS[p.from];
      if (!userId) return drop(res, 'unknown-sender');
      if (seen.has(p.id)) return drop(res, 'duplicate'); // checked last so unknown senders never poison the table
      seen.add(p.id);

      log.push('allow');
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        allow: true, userId, correlationId: crypto.randomUUID(), replyKey: `reply:${p.id}`,
        // Fields taken from the VERIFIED body so n8n never parses the untrusted raw body itself.
        session: evt.session, chatId: p.from, messageId: p.id, text: p.body,
      }));
    });
  });
  return new Promise((r) => server.listen(port, host, () => r({ server, log })));
}

module.exports = { start, USERS };
if (require.main === module) start({ port: 4101, bearerToken: process.env.GATE_TOKEN, hmacKey: process.env.HMAC_KEY }).then(() => console.log('gate-stub :4101'));
