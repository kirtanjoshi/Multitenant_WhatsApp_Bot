#!/usr/bin/env node
/**
 * Antigravity lifecycle hook bridge (pre-invocation | pre-tool | stop).
 * Reads hook JSON from stdin, forwards to local NestJS bridge, and prints
 * a single-line JSON response. Always fails open (exit 0 with `{}`).
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const EVENT_NAMES = {
  'pre-invocation': 'PreInvocation',
  'pre-tool': 'PreToolUse',
  stop: 'Stop',
};

function resolveHookSecret() {
  const fromEnv = process.env.ANTIGRAVITY_HOOK_SECRET?.trim();
  if (fromEnv) return fromEnv;

  try {
    const scriptDir = dirname(fileURLToPath(import.meta.url));
    const envPath = resolve(scriptDir, '..', 'apps', 'backend', '.env');
    const content = readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      if (key !== 'ANTIGRAVITY_HOOK_SECRET') continue;
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      return val;
    }
  } catch {
    // Missing or unreadable .env — fail open.
  }
  return '';
}

async function readStdin() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

function parsePayload(raw, mode) {
  let parsed = {};
  if (raw) {
    try {
      const val = JSON.parse(raw);
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        parsed = val;
      }
    } catch {
      parsed = {};
    }
  }
  if (!parsed.hookEventName && EVENT_NAMES[mode]) {
    parsed.hookEventName = EVENT_NAMES[mode];
  }
  return parsed;
}

async function main() {
  const mode = (process.argv[2] || '').trim().toLowerCase();
  if (!EVENT_NAMES[mode]) {
    process.stdout.write('{}\n');
    return;
  }
  const isPreTool = mode === 'pre-tool';
  const endpoint = isPreTool
    ? '/bridge/hooks/approval-wait'
    : '/bridge/hooks/event';
  const timeoutMs = isPreTool ? 125_000 : 5_000;

  const baseUrl = (
    process.env.ANTIGRAVITY_BRIDGE_URL || 'http://127.0.0.1:3100'
  ).replace(/\/+$/, '');
  const secret = resolveHookSecret();
  const rawStdin = await readStdin();
  const payload = parsePayload(rawStdin, mode);

  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(secret ? { 'X-Bridge-Hook-Secret': secret } : {}),
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    process.stdout.write('{}\n');
    return;
  }

  const data = await res.json().catch(() => null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    process.stdout.write('{}\n');
    return;
  }
  process.stdout.write(`${JSON.stringify(data)}\n`);
}

main()
  .catch(() => {
    process.stdout.write('{}\n');
  })
  .finally(() => {
    process.exit(0);
  });
