// node up.mjs - bring the live rig up and print what the human must do. Idempotent.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { dir, out, ensureOut, loadEnv, listening, startBg, wahaGet, sleep, N8N, WAHA } from './lib.mjs';

const ZENITH_DIR = 'E:\\Coding\\NextInTech\\Sesame\\zenit\\backend';
const env = loadEnv({ create: true });
ensureOut();

// 1. gate stub (host :4101). n8n reaches it via host.docker.internal.
if (await listening(4101)) console.log('gate stub already listening on 4101');
else {
  startBg('gate', process.execPath, ['gate-stub.js'], { env: { ...process.env, GATE_TOKEN: env.GATE_TOKEN, HMAC_KEY: env.HMAC_KEY } });
  console.log('started gate stub on 4101');
}

// 2. real Zenith on :4103 with its own existing env (we never read it). Use whatever already listens.
if (await listening(4103)) console.log('something already listens on 4103, reusing it as Zenith');
else {
  startBg('zenith', 'python', ['-m', 'uvicorn', 'app.main:app', '--host', '0.0.0.0', '--port', '4103'], { cwd: ZENITH_DIR });
  console.log('started Zenith on 4103 (log: out/zenith.out.log)');
}

// 3. compose
execFileSync('docker', ['compose', 'up', '-d'], { cwd: dir, stdio: 'inherit' });

// 4. wait for n8n production webhook to be registered (404 until the workflow is published+started)
async function waitFor(name, fn, tries = 120) {
  for (let i = 0; i < tries; i++) { try { if (await fn()) return; } catch { /* not up yet */ } await sleep(1000); }
  throw new Error(`timeout waiting for ${name}`);
}
await waitFor('n8n workflow webhook', async () => (await fetch(`${N8N}/webhook/waha`, { method: 'POST', body: '{}' })).status === 200);
console.log('n8n up, ingress workflow published (webhook /webhook/waha answers 200)');

// 5. WAHA session reaches SCAN_QR_CODE (or is already WORKING)
let status;
await waitFor('WAHA session', async () => {
  const r = await wahaGet(env, '/api/sessions/default');
  if (r.status === 404) { await fetch(`${WAHA}/api/sessions/default/start`, { method: 'POST', headers: { 'X-Api-Key': env.WAHA_API_KEY } }); return false; }
  status = (await r.json()).status;
  return status === 'SCAN_QR_CODE' || status === 'WORKING';
});
console.log('WAHA session default:', status);

if (status === 'SCAN_QR_CODE') {
  const r = await wahaGet(env, '/api/default/auth/qr', 'image/png');
  if (!r.ok) throw new Error(`QR fetch failed HTTP ${r.status}`);
  writeFileSync(join(out, 'qr.png'), Buffer.from(await r.arrayBuffer()));
  console.log('QR saved:', join(out, 'qr.png'));
}
console.log(`
HUMAN STEPS (see README.md)
 1. Open the QR PNG above. On a TEST phone number: WhatsApp > Linked devices > Link a device > scan.
 2. node status.mjs   (session should be WORKING). QR expires in ~60s: re-run node up.mjs for a new one.
 3. From a DIFFERENT phone, message the test number "hello".
 4. node pending.mjs  -> shows the sender id;  node allow.mjs <senderId>
 5. Message again: expect a reply from Zenith. "ping" and "help" are answered by n8n.`);
