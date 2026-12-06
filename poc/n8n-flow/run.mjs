// End-to-end test: node --env-file=.env run.mjs   (n8n must be up: docker compose up -d)
// REAL_ZENITH=1: do not start the mock; expects real Zenith on :4103 (uvicorn app.main:app --port 4103 in zenit/backend).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const require = createRequire(import.meta.url);
const waha = require('./mock-waha.js');
const gate = require('./gate-stub.js');
const zenith = require('./mock-zenith.js');

const { GATE_TOKEN, WAHA_API_KEY, HMAC_KEY } = process.env;
for (const k of ['GATE_TOKEN', 'WAHA_API_KEY', 'HMAC_KEY']) if (!process.env[k]) throw new Error(`missing env ${k}`);
const HOOK = 'http://127.0.0.1:5680/webhook/waha';
const REAL = process.env.REAL_ZENITH === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const marker = `mk${Date.now().toString(36)}`;

const w = await waha.start({ port: 4102, apiKey: WAHA_API_KEY });
const g = await gate.start({ port: 4101, bearerToken: GATE_TOKEN, hmacKey: HMAC_KEY });
const z = REAL ? { calls: [] } : await zenith.start({ port: 4103 });

// n8n owner setup (idempotent best-effort; webhooks work without it, the UI needs it)
try {
  await fetch('http://127.0.0.1:5680/rest/owner/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'poc@example.invalid', firstName: 'Poc', lastName: 'Owner', password: `Pw1-${HMAC_KEY.slice(0, 16)}` }) });
} catch { /* ignore */ }

let seq = 0;
const send = (over = {}, opts) => {
  const id = over.id || `false_${over.from || '111@lid'}_${marker}${seq++}`;
  return waha.signedWebhook(HOOK, waha.event({ id, from: '111@lid', body: `hello ${marker}`, ...over }), HMAC_KEY, opts);
};
const texts = () => w.calls.filter((c) => c.path === '/api/sendText');
async function waitFor(fn, ms = 20000) { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(50); } return false; }

// wait until the production webhook is registered (404 -> not active yet)
for (let ok = 0, i = 0; ok < 3 && i < 90; i++) { const r = await send({ from: '999@lid' }).catch(() => null); ok = r && r.status === 200 ? ok + 1 : 0; await sleep(1000); }
w.calls.length = 0; z.calls.length = 0;

const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); };
const quiet = async () => { await sleep(2500); };

// 1. valid DM -> exactly one sendText with the Zenith text
let t0 = Date.now();
const r1 = await send({ id: `dm_${marker}`, body: `what is two plus two? ${marker}` });
const ack = Date.now() - t0;
await waitFor(() => texts().length >= 1);
const rtt = (texts()[0]?.at ?? NaN) - t0;
await quiet();
const sent = texts();
const expected = REAL ? null : `[mock-zenith] what is two plus two? ${marker}`;
check('valid DM -> one sendText with Zenith text', r1.status === 200 && sent.length === 1 && (REAL ? !!sent[0].body.text : sent[0].body.text === expected) && sent[0].body.chatId === '111@lid' && sent[0].body.reply_to === `dm_${marker}`, `status=${r1.status} sends=${sent.length}`);
check('seen+typing sent before text', ['/api/sendSeen', '/api/startTyping', '/api/sendText'].every((p, i) => w.calls[i]?.path === p));
const realText = sent[0]?.body.text;

// 2. duplicate
w.calls.length = 0;
await send({ id: `dm_${marker}`, body: `what is two plus two? ${marker}` });
await quiet();
check('duplicate message -> no second send', w.calls.length === 0);

// 3. unknown sender
w.calls.length = 0; const zBefore = z.calls.length;
await send({ from: '555@lid' }); await quiet();
check('unknown sender -> no send, no Zenith call', w.calls.length === 0 && z.calls.length === zBefore);

// 4. bad signature
await send({}, { tamper: true }); await quiet();
check('bad signature -> no send', w.calls.length === 0);

// 5. group
await send({ from: '123-456@g.us' }); await quiet();
check('group message -> no send', w.calls.length === 0);

// 6. stale
await send({ timestamp: Date.now() - 10 * 60 * 1000 }); await quiet();
check('stale (10 min) -> no send', w.calls.length === 0);

// 7. deterministic commands bypass Zenith
const zc = z.calls.length;
await send({ body: 'ping' }); await waitFor(() => texts().length === 1);
await send({ body: 'help' }); await waitFor(() => texts().length === 2); await quiet();
check('help/ping handled in n8n, Zenith not called', texts().map((c) => c.body.text.slice(0, 4)).join() === 'pong,Comm' && z.calls.length === zc);

// 8. retry on failed sendText
w.calls.length = 0; w.failNextSendText(1);
await send({ body: `retry ${marker}` }); await waitFor(() => texts().length >= 2); await quiet();
check('sendText fails once -> n8n retries, 2 attempts', texts().length === 2);

// latency: 5 warm round trips
const lat = [];
for (let i = 0; i < 5; i++) { w.calls.length = 0; const s = Date.now(); await send({ body: `lat ${i} ${marker}` }); await waitFor(() => texts().length >= 1); lat.push(texts()[0].at - s); }
lat.sort((a, b) => a - b);
console.log(`latency: first=${rtt}ms webhook-ack=${ack}ms warm median=${lat[2]}ms (min ${lat[0]}, max ${lat[4]}) zenith=${REAL ? 'REAL' : 'MOCK'}`);
console.log(`gate decisions: ${JSON.stringify(g.log.reduce((m, k) => ((m[k] = (m[k] || 0) + 1), m), {}))}`);

// AT-11: n8n stored data must not contain message text
await sleep(1000);
mkdirSync('out', { recursive: true });
const cid = execFileSync('docker', ['compose', 'ps', '-q', 'n8n']).toString().trim();
for (const f of ['database.sqlite', 'database.sqlite-wal']) { try { execFileSync('docker', ['cp', `${cid}:/home/node/.n8n/${f}`, `out/${f}`], { stdio: 'ignore' }); } catch { /* wal may not exist */ } }
const db = new DatabaseSync('out/database.sqlite', { readOnly: true });
const execCount = db.prepare('SELECT count(*) c FROM execution_entity').get().c;
const dataCount = db.prepare('SELECT count(*) c FROM execution_data').get().c;
const hasText = (b) => b.includes(marker) || (realText && b.includes(realText));
const dbBytes = readFileSync('out/database.sqlite'); let walBytes = Buffer.alloc(0); try { walBytes = readFileSync('out/database.sqlite-wal'); } catch {}
check('AT-11: no executions stored (success+error)', execCount === 0 && dataCount === 0, `execution_entity=${execCount} execution_data=${dataCount}`);
// logical scan: every text/blob column of every live table
let liveHits = 0;
for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()) {
  const cols = db.prepare(`SELECT name FROM pragma_table_info('${name}')`).all().map((c) => c.name);
  for (const c of cols) liveHits += db.prepare(`SELECT count(*) n FROM "${name}" WHERE CAST("${c}" AS TEXT) LIKE ?`).get(`%${marker}%`).n;
}
check('AT-11: message text absent from every live n8n table', liveHits === 0, `hits=${liveHits}`);
const remnant = hasText(dbBytes.toString('latin1')) || hasText(walBytes.toString('latin1'));
console.log(`INFO  raw sqlite file/WAL bytes still contain the text: ${remnant} (freed pages are not zeroed; n8n has no secure_delete setting)`);
const wf = db.prepare('SELECT settings FROM workflow_entity').all().map((r) => r.settings).join();
console.log(`workflow settings in DB: ${wf}`);

console.log(results.every(Boolean) ? 'ALL PASS' : 'SOME FAILED');
process.exit(results.every(Boolean) ? 0 : 1);
