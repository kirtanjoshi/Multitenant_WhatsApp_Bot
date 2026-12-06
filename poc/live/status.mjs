// node status.mjs [N]   session status, workflow active, gate decisions, last N log lines (no message text)
import { execFileSync } from 'node:child_process';
import { loadEnv, wahaGet, gateLog, listening, dir, N8N } from './lib.mjs';
const env = loadEnv();
const n = Number(process.argv[2]) || 8;
const r = await wahaGet(env, '/api/sessions/default').catch(() => null);
const s = r?.ok ? await r.json() : null;
console.log('WAHA session:', s ? `${s.status}${s.me ? ' me=' + s.me.id : ''}` : 'unreachable');
const w = await fetch(`${N8N}/webhook/waha`, { method: 'POST', body: '{}' }).catch(() => null); // unsigned: gate drops it as bad-hmac
console.log('n8n workflow active:', w?.status === 200 ? 'yes' : `no (HTTP ${w?.status ?? 'unreachable'})`);
console.log('gate :4101', (await listening(4101)) ? 'up' : 'DOWN', '| zenith :4103', (await listening(4103)) ? 'up' : 'DOWN');
const log = gateLog();
console.log('gate decisions:', JSON.stringify(log.reduce((m, e) => ((m[e.d] = (m[e.d] || 0) + 1), m), {})));
for (const e of log.slice(-n)) console.log(' ', e.t, e.d, e.from || '');
// n8n/WAHA container logs: grep out anything that could carry text; show only warning/error-ish lines
try {
  const l = execFileSync('docker', ['compose', 'logs', '--no-color', '--tail', '200', 'waha', 'n8n'], { cwd: dir }).toString().split('\n')
    .filter((x) => /error|warn|fail|session|status/i.test(x) && !/"(body|text)"/.test(x)).slice(-n).map((x) => x.slice(0, 200));
  console.log('recent log lines (filtered):'); l.forEach((x) => console.log(' ', x));
} catch { /* docker down */ }
