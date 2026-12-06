// Mock WAHA: records POST /api/{sendText,sendSeen,startTyping,stopTyping}; X-Api-Key checked.
// Also: signedWebhook() posts an HMAC-SHA512 signed WAHA-style event at n8n. Plain Node.
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');

function start({ port, apiKey, host = '0.0.0.0' }) {
  const calls = [];
  let sendTextFailures = 0;
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const path = req.url.split('?')[0];
      if (req.method !== 'POST' || !/^\/api\/(sendText|sendSeen|startTyping|stopTyping)$/.test(path)) return res.writeHead(404).end();
      if (req.headers['x-api-key'] !== apiKey) return res.writeHead(401).end();
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks)); } catch { return res.writeHead(400).end(); }
      calls.push({ path, body, at: Date.now() });
      if (path === '/api/sendText' && sendTextFailures > 0) { sendTextFailures--; return res.writeHead(500).end('{}'); }
      res.writeHead(201, { 'Content-Type': 'application/json' }).end(JSON.stringify({ id: `mock_${calls.length}` }));
    });
  });
  return new Promise((r) => server.listen(port, host, () => r({ server, calls, failNextSendText: (n) => { sendTextFailures = n; } })));
}

// WAHA event envelope as in poc/waha/webhook-echo.js; header X-Webhook-Hmac = hex(HMAC-SHA512(key, rawBody)).
function event({ id, from, body, fromMe = false, timestamp = Date.now() }) {
  return { id: `evt_${id}`, event: 'message', session: 'default', timestamp, payload: { id, from, fromMe, body } };
}
async function signedWebhook(url, evt, hmacKey, { tamper = false } = {}) {
  const raw = Buffer.from(JSON.stringify(evt));
  const sig = crypto.createHmac('sha512', tamper ? 'wrong-key' : hmacKey).update(raw).digest('hex');
  return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Webhook-Hmac': sig, 'X-Webhook-Hmac-Algorithm': 'sha512' }, body: raw });
}

module.exports = { start, event, signedWebhook };
if (require.main === module) start({ port: 4102, apiKey: process.env.WAHA_API_KEY }).then(() => console.log('mock-waha :4102'));
