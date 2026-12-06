// WHATSAPP-12 PoC: local worker that runs one approved Claude Code job headlessly.
// Zero deps. Runs on Node >= 23.6 (native TS type stripping): `node worker.ts <job.json>`.
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

export type JobState = "accepted" | "running" | "succeeded" | "failed" | "cancelled";
export interface Job { jobId: string; projectId: string; prompt: string; subdir?: string }
export interface Project { path: string; allowedTools: string[] }
export type Registry = Record<string, Project>;
export interface JobStatus {
  jobId: string;
  state: JobState;
  sessionId?: string;
  result?: string;
  error?: string;
  errorCode?: "usage_limit" | "max_turns" | "timeout" | "exit" | "execution";
  costUsd?: number;
  updatedAt: string;
}

const TERMINAL: JobState[] = ["succeeded", "failed", "cancelled"];
const USAGE_LIMIT_RE = /usage limit|session limit|weekly limit|hit your .*limit|rate.?limit/i;
// Tools that execute code or reach the network are never allowed through the bridge in the PoC.
const FORBIDDEN_TOOLS = /^(Bash|PowerShell|REPL|WebFetch|WebSearch|mcp__)/;

// Strips the BOM that Windows PowerShell 5.1 writes, which JSON.parse rejects.
const readJson = (file: string) => JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));

export function loadRegistry(file: string): Registry {
  return readJson(file) as Registry;
}

/** Returns the real, allowlisted working directory or throws. */
export function resolveProjectDir(registry: Registry, projectId: string, subdir = "."): string {
  if (!Object.hasOwn(registry, projectId)) throw new Error(`unregistered project: ${projectId}`);
  const project = registry[projectId];
  if (!path.isAbsolute(project.path)) throw new Error(`project path must be absolute: ${projectId}`);
  const root = realpathSync(project.path);
  // realpath resolves symlinks/junctions, so a link inside the project cannot point outside it.
  const target = realpathSync(path.resolve(root, subdir));
  const rel = path.relative(root, target); // case-insensitive on win32; absolute if on another drive
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
    throw new Error(`path escapes project root: ${subdir}`);
  }
  return target;
}

export function safeTools(tools: string[]): string[] {
  const bad = tools.filter((t) => FORBIDDEN_TOOLS.test(t));
  if (bad.length) throw new Error(`tools not permitted: ${bad.join(",")}`);
  if (!tools.length) throw new Error("allowedTools is empty");
  return tools;
}

/** Pure reducer: one stream-json event -> next status. Terminal states are sticky. */
export function applyEvent(status: JobStatus, event: any): JobStatus {
  if (TERMINAL.includes(status.state) || !event || typeof event !== "object") return status;
  const next: JobStatus = { ...status, updatedAt: new Date().toISOString() };
  if (typeof event.session_id === "string") next.sessionId = event.session_id;

  if (event.type === "system" && event.subtype === "init") return { ...next, state: "running" };
  if (event.type !== "result") return next;

  next.costUsd = event.total_cost_usd;
  if (event.subtype === "success" && !event.is_error) {
    return { ...next, state: "succeeded", result: event.result };
  }
  const message = [event.result, ...(event.errors ?? [])].filter(Boolean).join("; ") || event.subtype;
  const errorCode = USAGE_LIMIT_RE.test(message) ? "usage_limit"
    : event.subtype === "error_max_turns" ? "max_turns" : "execution";
  return { ...next, state: "failed", error: message, errorCode };
}

export function buildArgs(tools: string[], maxTurns: number): string[] {
  const list = tools.join(",");
  return [
    "-p", // prompt goes via stdin: no arg-length limit, no flag injection from prompt text
    "--output-format", "stream-json", "--verbose",
    "--tools", list, // only these built-ins exist in the session
    "--allowedTools", list, // ...and they run without prompting
    "--permission-mode", "dontAsk", // anything else is denied, never prompted
    "--max-turns", String(maxTurns),
  ];
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } else {
    child.kill("SIGTERM");
  }
}

export interface RunOptions {
  registry: Registry;
  claudeBin?: string;
  maxTurns?: number;
  timeoutMs?: number;
  onStatus?: (s: JobStatus) => void;
}

export function runJob(job: Job, opts: RunOptions): { cancel: () => void; done: Promise<JobStatus> } {
  let status: JobStatus = { jobId: job.jobId, state: "accepted", updatedAt: new Date().toISOString() };
  const emit = (s: JobStatus) => { status = s; opts.onStatus?.(s); };
  emit(status);

  let cwd: string, tools: string[];
  try {
    cwd = resolveProjectDir(opts.registry, job.projectId, job.subdir);
    tools = safeTools(opts.registry[job.projectId].allowedTools);
  } catch (e) {
    emit({ ...status, state: "failed", errorCode: "execution", error: (e as Error).message });
    return { cancel: () => {}, done: Promise.resolve(status) };
  }

  const child = spawn(opts.claudeBin ?? "claude", buildArgs(tools, opts.maxTurns ?? 10), {
    cwd, shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdin!.end(job.prompt);
  let stderr = "";
  child.stderr!.on("data", (d) => { stderr = (stderr + d).slice(-4000); });

  const finish = (patch: Partial<JobStatus>) => {
    if (TERMINAL.includes(status.state)) return;
    emit({ ...status, ...patch, updatedAt: new Date().toISOString() });
    killTree(child);
  };
  const timer = setTimeout(() => finish({ state: "failed", errorCode: "timeout", error: "job timed out" }),
    opts.timeoutMs ?? 10 * 60_000);

  createInterface({ input: child.stdout! }).on("line", (line) => {
    let event: unknown;
    try { event = JSON.parse(line); } catch { return; } // non-JSON noise is ignored
    const next = applyEvent(status, event);
    if (next.state !== status.state || next.sessionId !== status.sessionId) emit(next);
  });

  const done = new Promise<JobStatus>((resolve) => {
    child.on("error", (e) => finish({ state: "failed", errorCode: "exit", error: e.message }));
    child.on("close", (code) => {
      clearTimeout(timer);
      const tail = stderr.trim();
      finish({ state: "failed", errorCode: USAGE_LIMIT_RE.test(tail) ? "usage_limit" : "exit",
        error: `claude exited ${code} without a result${tail ? `: ${tail}` : ""}` });
      resolve(status);
    });
  });

  return { cancel: () => finish({ state: "cancelled" }), done };
}

// CLI: node worker.ts <job.json> [projects.json]
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [jobFile, regFile = path.join(import.meta.dirname, "projects.json")] = process.argv.slice(2);
  const job = readJson(jobFile) as Job;
  const handle = runJob(job, {
    registry: loadRegistry(regFile),
    claudeBin: process.env.CLAUDE_BIN,
    maxTurns: Number(process.env.MAX_TURNS ?? 3),
    onStatus: (s) => console.log(JSON.stringify(s)),
  });
  process.on("SIGINT", handle.cancel);
  handle.done.then((s) => { process.exitCode = s.state === "succeeded" ? 0 : 1; });
}
