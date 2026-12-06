// Outbound-only local laptop worker for WhatsApp AI Assistant (WHATSAPP-27).
// Supports both Antigravity (local ConversationService) and Claude Code CLI (scrubbed env).
// Usage:
//   CONTROL_PLANE_URL=http://localhost:3100 BRIDGE_WORKER_TOKEN=wrk_... node worker/bridge-worker.mjs
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

const BASE_URL = (process.env.CONTROL_PLANE_URL || 'http://localhost:3100').replace(/\/+$/, '');
const WORKER_TOKEN = process.env.BRIDGE_WORKER_TOKEN || '';
const POLL_MS = Number(process.env.BRIDGE_POLL_MS || 3000);
const HEARTBEAT_MS = 10_000;

if (!WORKER_TOKEN.startsWith('wrk_')) {
  console.error('Set BRIDGE_WORKER_TOKEN=wrk_... (mint one from the Admin Dashboard > Coding Bridge)');
  process.exit(1);
}

let activeChild = null;
let activeJobId = null;

async function api(path, body = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${WORKER_TOKEN}`,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json?.error?.message || `HTTP ${res.status}`);
  return json.data ?? json;
}

/** Scrubbed env for headless Claude Code jobs (PRD v0.5 Section 05). */
function scrubbedEnv() {
  const allow = [
    'PATH',
    'Path',
    'HOME',
    'USERPROFILE',
    'SYSTEMROOT',
    'SystemRoot',
    'COMSPEC',
    'ComSpec',
    'TEMP',
    'TMP',
    'ANTHROPIC_API_KEY',
  ];
  const env = {};
  for (const k of allow) {
    if (process.env[k]) env[k] = process.env[k];
  }
  return env;
}

async function runAntigravityJob(job) {
  const lsAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!lsAddr || !csrf) {
    throw new Error(
      'ANTIGRAVITY_LS_ADDRESS and ANTIGRAVITY_CSRF_TOKEN must be set to use the Antigravity runner',
    );
  }
  const payload = {
    title: `WhatsApp: ${job.projectName}`,
    tags: ['whatsapp-bridge'],
    prompt: [{ text: job.prompt }],
    ...(job.antigravityProjectId ? { projectId: job.antigravityProjectId } : {}),
  };
  const res = await fetch(
    `http://${lsAddr}/product.v1.ConversationService/CreateConversation`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify(payload),
    },
  );
  if (!res.ok) {
    throw new Error(`Antigravity CreateConversation failed (HTTP ${res.status})`);
  }
  const data = await res.json();
  const convId = data?.conversation?.id || 'started';
  await api(`/bridge/worker/jobs/${job.id}/update`, {
    status: 'completed',
    exitCode: 0,
    summary: `Started Antigravity conversation (${convId}) in ${job.projectName}.`,
  });
}

async function runClaudeJob(job) {
  if (!existsSync(job.workingDir)) {
    throw new Error(`Working directory does not exist: ${job.workingDir}`);
  }
  const output = [];
  await new Promise((resolve, reject) => {
    const child = spawn('claude', ['-p', job.prompt, '--output-format', 'text'], {
      cwd: job.workingDir,
      env: scrubbedEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    activeChild = child;

    const handleChunk = (buf) => {
      const lines = buf.toString('utf8').split(/\r?\n/).filter(Boolean);
      for (const line of lines) {
        output.push(line);
        void api(`/bridge/worker/jobs/${job.id}/update`, { logLine: line }).catch(() => {});
      }
    };
    child.stdout.on('data', handleChunk);
    child.stderr.on('data', handleChunk);
    child.on('error', reject);
    child.on('close', async (code) => {
      activeChild = null;
      const summary = output.slice(-10).join('\n') || `Exited with code ${code}`;
      await api(`/bridge/worker/jobs/${job.id}/update`, {
        status: code === 0 ? 'completed' : 'failed',
        exitCode: code ?? 1,
        summary,
      });
      resolve();
    });
  });
}

async function executeJob(job) {
  activeJobId = job.id;
  console.log(`[worker] starting job ${job.id} (${job.runner}) in ${job.workingDir}`);
  try {
    if (job.runner === 'antigravity') {
      await runAntigravityJob(job);
    } else {
      await runClaudeJob(job);
    }
    console.log(`[worker] finished job ${job.id}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[worker] job ${job.id} failed:`, msg);
    await api(`/bridge/worker/jobs/${job.id}/update`, {
      status: 'failed',
      exitCode: 1,
      summary: msg,
    }).catch(() => {});
  } finally {
    activeJobId = null;
  }
}

setInterval(async () => {
  try {
    const hb = await api('/bridge/worker/heartbeat');
    if (hb.cancelJobId && hb.cancelJobId === activeJobId && activeChild) {
      console.log(`[worker] cancelling active job ${activeJobId}`);
      activeChild.kill('SIGTERM');
      await api(`/bridge/worker/jobs/${activeJobId}/update`, {
        status: 'cancelled',
        summary: 'Cancelled by user',
      }).catch(() => {});
    }
  } catch (err) {
    console.warn('[worker] heartbeat error:', err.message);
  }
}, HEARTBEAT_MS);

console.log(`[worker] connected to ${BASE_URL}, polling every ${POLL_MS}ms...`);
while (true) {
  if (!activeJobId) {
    try {
      const { job } = await api('/bridge/worker/poll');
      if (job) await executeJob(job);
    } catch (err) {
      console.warn('[worker] poll error:', err.message);
    }
  }
  await new Promise((r) => setTimeout(r, POLL_MS));
}
