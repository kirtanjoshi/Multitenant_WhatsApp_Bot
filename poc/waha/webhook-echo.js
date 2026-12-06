// WAHA webhook echo PoC (WHATSAPP-8). Node >= 20.6, stdlib only.
// Run:       node --env-file=.env webhook-echo.js
// Self-test: node webhook-echo.js --selftest   (no network, no WAHA needed)
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const assert = require('node:assert');

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_EVENT_AGE_MS = 5 * 60 * 1000; // ponytail: replay window; WAHA retries (2+4+8+16s) fit inside
const DEDUP_TTL_MS = 10 * 60 * 1000; // ponytail: in-memory Map, lost on restart; prod = Redis SET NX / DB unique key

// WAHA signs the raw request body: X-Webhook-Hmac = hex(HMAC-SHA512(key, body)).
function verifyHmac(rawBody, signatureHex, key) {
  if (!signatureHex || !key) return false;
  const expected = crypto.createHmac('sha512', key).update(rawBody).digest();
  const given = Buffer.from(String(signatureHex), 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

// Returns {chatId, text, messageId} for a DM we should answer, or null with a reason.
function classify(event, now = Date.now()) {
  if (!event || event.event !== 'message') return { skip: 'not a message event' };
  if (typeof event.timestamp === 'number' && now - event.timestamp > MAX_EVENT_AGE_MS) return { skip: 'stale event' };
  const p = event.payload || {};
  if (!p.id || !p.from) return { skip: 'missing id/from' };
  if (p.fromMe) return { skip: 'self message' };
  if (!/@(c\.us|lid)$/.test(p.from)) return { skip: 'not a direct chat' }; // drops @g.us, @newsletter, status@broadcast
  if (typeof p.body !== 'string' || !p.body.trim()) return { skip: 'no text body' };
  return { chatId: p.from, text: p.body, messageId: p.id };
}

function createDedup(ttlMs = DEDUP_TTL_MS) {
  const seen = new Map();
  return function isDuplicate(id, now = Date.now()) {
    for (const [k, t] of seen) if (now - t > ttlMs) seen.delete(k); else break; // insertion-ordered
    if (seen.has(id)) return true;
    seen.set(id, now);
    return false;
  };
}

async function wahaPost(path, body) {
  const res = await fetch(`${process.env.WAHA_BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Api-Key': process.env.WAHA_API_KEY },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`WAHA ${path} -> HTTP ${res.status}`);
}

// Seen -> short typing -> reply, per WAHA "how to avoid blocking" guidance.
async function reply(session, msg) {
  await wahaPost('/api/sendSeen', { session, chatId: msg.chatId });
  await wahaPost('/api/startTyping', { session, chatId: msg.chatId });
  await new Promise((r) => setTimeout(r, 1000 + Math.random() * 1500));
  await wahaPost('/api/stopTyping', { session, chatId: msg.chatId });
  await wahaPost('/api/sendText', { session, chatId: msg.chatId, text: `echo: ${msg.text.slice(0, 500)}`, reply_to: msg.messageId });
}

function startServer() {
  for (const k of ['WAHA_BASE_URL', 'WAHA_API_KEY', 'WAHA_HOOK_HMAC_KEY']) {
    if (!process.env[k]) { console.error(`missing env ${k}`); process.exit(1); }
  }
  const isDuplicate = createDedup();
  const port = Number(process.env.ECHO_PORT || 4000);

  http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/webhook') { res.writeHead(404).end(); return; }
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY_BYTES) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      if (!verifyHmac(raw, req.headers['x-webhook-hmac'], process.env.WAHA_HOOK_HMAC_KEY)) {
        console.warn('rejected: bad HMAC'); res.writeHead(401).end(); return;
      }
      let event;
      try { event = JSON.parse(raw); } catch { res.writeHead(400).end(); return; }
      res.writeHead(200).end(); // ack fast so WAHA does not retry while we reply

      const msg = classify(event);
      if (msg.skip) { console.log(`skip ${event.id}: ${msg.skip}`); return; }
      if (isDuplicate(msg.messageId)) { console.log(`skip ${event.id}: duplicate ${msg.messageId}`); return; }
      console.log(`reply ${event.id} session=${event.session}`); // no body/phone in logs
      reply(event.session, msg).catch((e) => console.error(`reply failed ${event.id}: ${e.message}`));
    });
  }).listen(port, '127.0.0.1', () => console.log(`webhook-echo on http://127.0.0.1:${port}/webhook`));
}

function selfTest() {
  const key = 'test-key';
  const body = Buffer.from('{"event":"message"}');
  const sig = crypto.createHmac('sha512', key).update(body).digest('hex');
  assert.ok(verifyHmac(body, sig, key));
  assert.ok(!verifyHmac(Buffer.from('{"event":"message "}'), sig, key), 'tampered body');
  assert.ok(!verifyHmac(body, sig, 'other-key'), 'wrong key');
  assert.ok(!verifyHmac(body, undefined, key), 'missing header');
  assert.ok(!verifyHmac(body, 'abc', key), 'short sig');

  const now = Date.now();
  const ev = (payload, extra = {}) => ({ id: 'evt_1', event: 'message', session: 'default', timestamp: now, payload, ...extra });
  const dm = { id: 'false_111@lid_AAA', from: '111@lid', fromMe: false, body: 'hi' };
  assert.deepStrictEqual(classify(ev(dm), now), { chatId: '111@lid', text: 'hi', messageId: dm.id });
  assert.ok(classify(ev({ ...dm, from: '977980000000@c.us' }), now).chatId);
  assert.ok(classify(ev({ ...dm, fromMe: true }), now).skip);
  assert.ok(classify(ev({ ...dm, from: '123-456@g.us' }), now).skip);
  assert.ok(classify(ev({ ...dm, from: 'status@broadcast' }), now).skip);
  assert.ok(classify(ev({ ...dm, body: '' }), now).skip);
  assert.ok(classify(ev(dm, { event: 'message.any' }), now).skip);
  assert.ok(classify(ev(dm, { timestamp: now - MAX_EVENT_AGE_MS - 1 }), now).skip);

  const isDup = createDedup(1000);
  assert.ok(!isDup('a', 0));
  assert.ok(isDup('a', 500));
  assert.ok(!isDup('a', 2000), 'expired entry');
  console.log('selftest ok');
}

if (process.argv.includes('--selftest')) selfTest(); else startServer();
