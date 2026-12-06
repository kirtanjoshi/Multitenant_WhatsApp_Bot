// Shared helpers for up/status/down/allow/pending. Plain Node, no deps.
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const dir = dirname(fileURLToPath(import.meta.url));
export const out = join(dir, 'out');
export const WAHA = 'http://127.0.0.1:3300';
export const N8N = 'http://127.0.0.1:5682';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function loadEnv({ create = false } = {}) {
  const f = join(dir, '.env');
  if (!existsSync(f) && create) {
    const r = () => randomBytes(24).toString('hex');
    writeFileSync(f, ['N8N_ENCRYPTION_KEY', 'POSTGRES_PASSWORD', 'GATE_TOKEN', 'WAHA_API_KEY', 'HMAC_KEY'].map((k) => `${k}=${r()}`).join('\n') + '\n');
  }
  return Object.fromEntries(readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}
export const ensureOut = () => mkdirSync(out, { recursive: true });
export const wahaGet = (env, path, accept = 'application/json') =>
  fetch(WAHA + path, { headers: { 'X-Api-Key': env.WAHA_API_KEY, Accept: accept } });
// gate.log lines: {t, d: decision, from?}. Never contains message text.
export function gateLog() {
  try { return readFileSync(join(out, 'gate.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
}

import net from 'node:net';
import { spawn } from 'node:child_process';
import { openSync, rmSync } from 'node:fs';
export const listening = (port) => new Promise((res) => {
  const s = net.connect({ port, host: '127.0.0.1' }, () => { s.destroy(); res(true); });
  s.on('error', () => res(false));
});
// Start a detached background process, remember pid in out/<name>.pid so down.mjs only stops what we started.
export function startBg(name, cmd, args, { cwd = dir, env = process.env } = {}) {
  ensureOut();
  const fd = openSync(join(out, `${name}.out.log`), 'a');
  const p = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
  p.unref();
  writeFileSync(join(out, `${name}.pid`), String(p.pid));
}
export function stopBg(name) {
  const f = join(out, `${name}.pid`);
  if (!existsSync(f)) return false;
  try { spawn('taskkill', ['/PID', readFileSync(f, 'utf8').trim(), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
  rmSync(f);
  return true;
}
