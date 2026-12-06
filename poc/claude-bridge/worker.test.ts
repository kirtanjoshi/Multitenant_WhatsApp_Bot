import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { applyEvent, buildArgs, resolveProjectDir, safeTools, type JobStatus } from "./worker.ts";

const base = mkdtempSync(path.join(tmpdir(), "bridge-test-"));
const root = path.join(base, "proj");
const outside = path.join(base, "secret");
mkdirSync(path.join(root, "src"), { recursive: true });
mkdirSync(outside);
const registry = { p1: { path: root, allowedTools: ["Read", "Glob"] }, rel: { path: "proj", allowedTools: ["Read"] } };

test("registered project resolves to its real path", () => {
  assert.equal(resolveProjectDir(registry, "p1"), realpathSync(root));
  assert.equal(resolveProjectDir(registry, "p1", "src"), realpathSync(path.join(root, "src")));
});

test("unregistered and prototype project ids are rejected", () => {
  for (const id of ["nope", "__proto__", "constructor", "toString"]) {
    assert.throws(() => resolveProjectDir(registry, id), /unregistered/);
  }
});

test("relative registry paths are rejected", () => {
  assert.throws(() => resolveProjectDir(registry, "rel"), /absolute/);
});

test("path traversal is rejected", () => {
  for (const sub of ["..", "../secret", "src/../../secret", outside, "..\\secret"]) {
    assert.throws(() => resolveProjectDir(registry, "p1", sub), /escapes|ENOENT/, sub);
  }
});

test("sibling dir sharing the root prefix is rejected", () => {
  mkdirSync(root + "-evil");
  assert.throws(() => resolveProjectDir(registry, "p1", "../proj-evil"), /escapes/);
});

test("symlink/junction escaping the root is rejected", () => {
  try { symlinkSync(outside, path.join(root, "link"), "junction"); } catch { return; } // no privilege: skip
  assert.throws(() => resolveProjectDir(registry, "p1", "link"), /escapes/);
});

test("code-running and network tools are refused", () => {
  assert.deepEqual(safeTools(["Read", "Glob"]), ["Read", "Glob"]);
  for (const t of ["Bash", "Bash(git *)", "PowerShell", "WebFetch", "mcp__x__y"]) {
    assert.throws(() => safeTools(["Read", t]), /not permitted/);
  }
  assert.throws(() => safeTools([]), /empty/);
});

test("args never contain the prompt", () => {
  const args = buildArgs(["Read", "Glob"], 3);
  assert.deepEqual(args.slice(args.indexOf("--tools"), args.indexOf("--tools") + 2), ["--tools", "Read,Glob"]);
  assert.ok(args.includes("dontAsk") && args.includes("stream-json") && args.includes("3"));
});

// Recorded-shape events (per code.claude.com headless docs + local run).
const init = { type: "system", subtype: "init", session_id: "s-1", cwd: "x", tools: ["Read"] };
const assistant = { type: "assistant", session_id: "s-1", message: { content: [{ type: "text", text: "hi" }] } };
const start = (): JobStatus => ({ jobId: "j1", state: "accepted", updatedAt: "" });
const replay = (...events: unknown[]) => events.reduce<JobStatus>((s, e) => applyEvent(s, e), start());

test("init -> running with session id", () => {
  const s = replay(init);
  assert.equal(s.state, "running");
  assert.equal(s.sessionId, "s-1");
});

test("success result -> succeeded", () => {
  const s = replay(init, assistant, { type: "result", subtype: "success", is_error: false, result: "done", session_id: "s-1", total_cost_usd: 0.01 });
  assert.deepEqual([s.state, s.result, s.costUsd], ["succeeded", "done", 0.01]);
});

test("max turns -> failed/max_turns", () => {
  const s = replay(init, { type: "result", subtype: "error_max_turns", is_error: true, errors: [], session_id: "s-1" });
  assert.deepEqual([s.state, s.errorCode], ["failed", "max_turns"]);
});

test("usage limit surfaces as usage_limit, not retried", () => {
  const s = replay(init, { type: "result", subtype: "success", is_error: true, result: "You've hit your session limit · resets 3:45pm", session_id: "s-1" });
  assert.deepEqual([s.state, s.errorCode], ["failed", "usage_limit"]);
  assert.match(s.error!, /resets 3:45pm/);
});

test("execution error -> failed/execution", () => {
  const s = replay(init, { type: "result", subtype: "error_during_execution", is_error: true, errors: ["boom"] });
  assert.deepEqual([s.state, s.errorCode, s.error], ["failed", "execution", "boom"]);
});

test("terminal states are sticky and junk is ignored", () => {
  const cancelled = { ...replay(init), state: "cancelled" as const };
  assert.equal(applyEvent(cancelled, { type: "result", subtype: "success", is_error: false }), cancelled);
  const running = replay(init);
  assert.equal(applyEvent(running, null), running);
  assert.equal(applyEvent(running, "x").state, "running");
});
