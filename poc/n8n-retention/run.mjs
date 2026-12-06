// node run.mjs [groups...]   groups: A B C H I L D P (default: all). Prints PASS/FAIL tables; needs docker. Mock upstream on :5684.
import { execFileSync } from "node:child_process";
import * as L from "./lib.mjs";
import { mainWf, parentWf, subWf, errorWf, probeWf } from "./workflows.mjs";
import { measure, summary, none, rows } from "./scenarios.mjs";

const want = process.argv.slice(2).map((s) => s.toUpperCase()); const on = (g) => !want.length || want.includes(g);
const mock = L.startMock();
const NOPRUNE = { EXECUTIONS_DATA_PRUNE: "false" };
const main = (id) => ({ credId, settings, endpoint }) => mainWf({ name: id, path: `p-${id}`, settings, credId, endpoint });
async function run(id, label, def, { settings = none, endpoint = "ok", n = 3, expect, note } = {}) {
  const m = L.markers(id), c = await L.mkCred(m.refresh);
  await L.deploy(def({ credId: c.id, settings, endpoint }));
  return measure(id, label, m, await L.fire(`p-${id}`, m, n), { expect, note });
}
const mkSub = async (id, subSettings) => { const m = L.markers(id), c = await L.mkCred(m.refresh); const sub = await L.deploy(subWf({ name: `${id}-sub`, settings: subSettings, credId: c.id })); return { m, sub }; };

// ---- A: defaults (prune ON) + workflow none: the SPIKE_FINDINGS claim ----
async function groupA() {
  console.log("\n######## A: defaults (EXECUTIONS_DATA_PRUNE=true, hard-delete buffer 1h, hard-delete interval 15min), workflow none/none");
  await L.stackUp();
  await run("a", "(a) none + prune ON (defaults)", main("a"));
  console.log("    executions:\n" + L.psql('select id,status,"startedAt","deletedAt" from execution_entity'));
}

// ---- B: prune OFF: b, controls, d, e, f, g, then Postgres physical stages ----
async function groupB() {
  console.log("\n######## B: EXECUTIONS_DATA_PRUNE=false");
  const start = rows.length;
  await L.stackUp({ n8nEnv: NOPRUNE, pg: {} });
  await run("b", "(b) none + prune OFF", main("b"));
  await run("ctl", "CONTROL save=all, success", main("ctl"), { settings: {}, expect: "residue" });
  await run("ctle", "CONTROL save=all, upstream 500", main("ctle"), { settings: {}, endpoint: "fail", expect: "residue" });
  for (const [id, ss, label] of [["d1", {}, "(d1) parent none -> sub UNSET settings"], ["d2", none, "(d2) parent none -> sub none"]]) {
    const { m, sub } = await mkSub(id, ss);
    await L.deploy(parentWf({ name: id, path: `p-${id}`, settings: none, subId: sub.id }));
    await measure(id, label, m, await L.fire(`p-${id}`, m, 3));
  }
  await run("e1", "(e1) fails, none, no error workflow", main("e1"), { endpoint: "fail" });
  for (const [id, es, label] of [["e2a", {}, "(e2a) fails, none, error-wf UNSET settings"], ["e2b", none, "(e2b) fails, none, error-wf none"]]) {
    const m = L.markers(id), c = await L.mkCred(m.refresh);
    const ew = await L.deploy(errorWf({ name: `${id}-err`, settings: es }));
    await L.deploy(mainWf({ name: id, path: `p-${id}`, settings: { ...none, errorWorkflow: ew.id }, credId: c.id, endpoint: "fail" }));
    await measure(id, label, m, await L.fire(`p-${id}`, m, 3));
  }
  for (const [id, saveManual, expect, label] of [["f1", false, undefined, "(f1) manual run, saveManualExecutions=false"], ["f2", true, "residue", "CONTROL manual run, saveManualExecutions=true"]]) {
    const m = L.markers(id), c = await L.mkCred(m.refresh);
    const w = await L.deploy(mainWf({ name: id, path: `p-${id}`, settings: { ...none, saveManualExecutions: saveManual }, credId: c.id }), { activate: false });
    const item = { json: { headers: {}, params: {}, query: {}, body: { event: "message", payload: { body: m.msg }, lease: m.lease } } };
    const res = await L.api("POST", `/rest/workflows/${w.id}/run`, { triggerToStartFrom: { name: "Webhook", data: { startTime: Date.now(), executionIndex: 0, executionTime: 0, source: [], data: { main: [[item]] } } } });
    await measure(id, label, m, [{ text: JSON.stringify(res) }], { expect });
  }
  await run("g", "(g) none + saveExecutionProgress=true", main("g"), { settings: { ...none, saveExecutionProgress: true } });
  await pgStages(rows.slice(start).filter((r) => r.expect !== "residue" && r.id !== "ctl"));
}

/** Staged Postgres cleanup of the 'none' scenarios' dead data: dead tuples, VACUUM, VACUUM FULL, WAL rollover. */
async function pgStages(subset, title = "B-pg") {
  console.log(`\n######## ${title}: raw PGDATA residue stages for ${subset.map((r) => r.id).join(",")} (controls excluded). Hits = msg+lease+refresh occurrences`);
  const strs = subset.flatMap((r) => [r.m.msg, r.m.lease, r.m.refresh]);
  const step = (name, sql) => {
    if (sql) for (const s of [].concat(sql)) L.psql(s);
    L.psql("checkpoint"); const x = L.pgRawMulti(strs);
    const dead = L.psql("select relname||'='||n_dead_tup from pg_stat_user_tables where relname in ('execution_entity','execution_data')").replace(/\n/g, " ");
    console.log(`  ${name.padEnd(58)} heap=${String(x.heap).padEnd(4)} WAL=${String(x.wal).padEnd(4)} other=${x.other}  walFiles=${L.walCount()}  dead:${dead}`);
    return x;
  };
  step("after runs + CHECKPOINT (dead tuples, no vacuum)");
  step("after VACUUM (plain, db-wide)", "vacuum");
  step("after VACUUM FULL (rewrites tables)", "vacuum full");
  step("after 4x pg_switch_wal + CHECKPOINT", ["select pg_switch_wal()", "select pg_switch_wal()", "select pg_switch_wal()", "select pg_switch_wal()"]);
  L.psql("create table junk as select repeat(md5(random()::text),30) v from generate_series(1,120000)"); L.psql("drop table junk");
  const fin = step("after ~150MB of filler WAL (junk table created+dropped) + CHECKPOINT");
  step("after VACUUM FULL again + CHECKPOINT", "vacuum full");
  console.log(`  verdict WAL/heap residue after filler rollover: ${fin.heap + fin.wal === 0 ? "PASS (gone)" : "FAIL (still on disk: " + fin.files.slice(0, 6).join(",") + ")"}`);
}

// ---- C: prune ON, buffer 0, short max age, fast intervals ----
async function groupC() {
  console.log("\n######## C: EXECUTIONS_DATA_PRUNE=true, HARD_DELETE_BUFFER=0, MAX_AGE=1h, HARD/SOFT_DELETE_INTERVAL=1min");
  await L.stackUp({ n8nEnv: { EXECUTIONS_DATA_PRUNE: "true", EXECUTIONS_DATA_HARD_DELETE_BUFFER: "0", EXECUTIONS_DATA_MAX_AGE: "1", EXECUTIONS_DATA_PRUNE_HARD_DELETE_INTERVAL: "1", EXECUTIONS_DATA_PRUNE_SOFT_DELETE_INTERVAL: "1" } });
  const x = await run("c", "(c) none + prune ON + buffer 0 + 1min intervals (t+5s)", main("c"));
  for (let t = 1; t <= 6; t++) {
    await L.sleep(30000);
    const d = L.dumpScan(x.m), live = L.psql("select count(*) from execution_data");
    console.log(`  t+${5 + 30 * t}s  pg_dump hits=${L.fmt(d)}  execution_data rows=${live}`);
    if (L.zero(d)) { console.log(`  rows hard-deleted by t+~${5 + 30 * t}s`); break; }
  }
  const m = x.m; L.psql("checkpoint");
  console.log("  PGDATA raw after prune + CHECKPOINT:", JSON.stringify(L.pgRawScan(m)), " logs:", L.fmt(L.logScan(m)));
}

// ---- H: binary data mode for the raw webhook body (default is filesystem in 3.4.4) ----
async function groupH() {
  for (const [mode, label] of [["default", "memory"], ["filesystem", "filesystem (3.4.4 default)"], ["database", "database"]]) {
    console.log(`\n######## H: N8N_DEFAULT_BINARY_DATA_MODE=${mode}`);
    await L.stackUp({ n8nEnv: { ...NOPRUNE, N8N_DEFAULT_BINARY_DATA_MODE: mode, N8N_AVAILABLE_BINARY_DATA_MODES: mode === "default" ? "filesystem" : mode } });
    const x = await run(`h-${mode.slice(0, 4)}`, `(h) rawBody, none, prune OFF, binary mode ${label}`, main(`h${mode.slice(0, 3)}`));
    console.log("    binary files in container:", L.n8nExec("sh", "-c", "find /home/node/.n8n -type f | grep -v -E '/config$|/nodes/|/.cache' | head -20 || true").trim() || "(none)");
    const saved = await run(`hs-${mode.slice(0, 4)}`, `(h) CONTROL save=all, binary mode ${label}`, main(`hs${mode.slice(0, 3)}`), { settings: {}, expect: "residue" });
  }
}

// ---- I: kill -9 mid-execution ----
const offlineFs = (m) => { // n8n container is dead: scan its volume from a throwaway container
  const out = {};
  for (const k of ["msg", "lease", "refresh"]) {
    let o = ""; try { o = execFileSync("docker", ["run", "--rm", "--entrypoint", "sh", "-v", "n8n-retention_n8n_data:/v:ro", "n8nio/n8n:3.4.4", "-c", `grep -rFo -- '${m[k]}' /v 2>/dev/null | cut -d: -f1 | sort | uniq -c`], { encoding: "utf8" }); } catch {}
    out[k] = o.trim() ? o.trim().split("\n").map((l) => l.trim()).join("; ") : 0;
  }
  return out;
};
async function groupI() {
  for (const [tag, env, label] of [["i1", { ...NOPRUNE, N8N_DEFAULT_BINARY_DATA_MODE: "filesystem" }, "prune OFF + filesystem binary"], ["i2", {}, "defaults (prune ON)"]]) {
    console.log(`\n######## I: kill -9 mid-execution, ${label}`);
    await L.stackUp({ n8nEnv: env });
    const flows = [];
    for (const [suffix, progress] of [["", false], ["p", true]]) {
      const id = tag + suffix, m = L.markers(id), c = await L.mkCred(m.refresh);
      await L.deploy(mainWf({ name: id, path: `p-${id}`, settings: { ...none, saveExecutionProgress: progress }, credId: c.id, endpoint: "slow" }));
      flows.push({ id, m, progress });
    }
    await Promise.all(flows.flatMap((f) => [L.fire(`p-${f.id}`, f.m, 3)]));
    await L.sleep(6000);
    console.log("  running executions:", L.psql("select status,count(*) from execution_entity group by 1").replace(/\n/g, "; ") || "(none)");
    for (const f of flows) console.log(`  [${f.id}] progress=${f.progress} BEFORE kill: pg_dump=${L.fmt(L.dumpScan(f.m))}  fs=${L.fmt(L.fsScan(f.m))}`);
    L.dc(["kill", "-s", "KILL", "n8n"]); L.psql("checkpoint");
    for (const f of flows) console.log(`  [${f.id}] AFTER kill -9 (n8n down): pg_dump=${L.fmt(L.dumpScan(f.m))}  raw=${L.fmt(L.pgRawScan(f.m))}  volume=${JSON.stringify(offlineFs(f.m))}`);
    L.dc(["start", "n8n"]); await L.waitN8n(); await L.sleep(30000); await L.login();
    console.log("  after restart executions:", L.psql("select status,count(*) from execution_entity group by 1").replace(/\n/g, "; ") || "(none)");
    for (const f of flows) await measure(`${f.id}`, `(i) kill -9 mid-run, ${label}, progress=${f.progress}, after restart+30s`, f.m, [], { settle: 1000 });
    L.dc(["exec", "-T", "n8n", "sh", "-c", "true"]);
  }
}

// ---- L: debug log level ----
async function groupL() {
  console.log("\n######## L: N8N_LOG_LEVEL=debug, prune OFF, none; success + failing flows");
  await L.stackUp({ n8nEnv: { ...NOPRUNE, N8N_LOG_LEVEL: "debug" } });
  await run("l1", "(log) debug level, success, none", main("l1"));
  await run("l2", "(log) debug level, upstream 500, none", main("l2"), { endpoint: "fail" });
  await run("l3", "CONTROL debug level, save=all, success", main("l3"), { settings: {}, expect: "residue" });
  console.log("  debug log lines total:", L.logs().split("\n").length);
}

// ---- P: Postgres mitigation (autovacuum aggressive + wal_recycle=off) vs default ----
async function groupP() {
  console.log("\n######## P: mitigation test: autovacuum=on (naptime 10s, threshold 50), wal_recycle=off, prune OFF, none");
  const start = rows.length;
  await L.stackUp({ n8nEnv: NOPRUNE, pg: { AUTOVAC: "on", AUTOVAC_NAPTIME: "10s", AUTOVAC_THRESHOLD: "50", WAL_RECYCLE: "off" } });
  const x = await run("p1", "(P) none + prune OFF + autovacuum on + wal_recycle off", main("p1"), { n: 20 });
  const strs = [x.m.msg, x.m.lease, x.m.refresh], at = (n) => { L.psql("checkpoint"); const r = L.pgRawMulti(strs); console.log(`  ${n.padEnd(46)} heap=${r.heap} WAL=${r.wal}  dead:${L.psql("select relname||'='||n_dead_tup from pg_stat_user_tables where relname in ('execution_entity','execution_data')").replace(/\n/g, " ")}`); return r; };
  at("t+5s (just after run)");
  await L.sleep(45000); at("t+50s (autovacuum had 4 naptimes)");
  L.psql("select pg_switch_wal()"); L.psql("select pg_switch_wal()"); at("after 2x pg_switch_wal");
  L.psql("create table junk as select repeat(md5(random()::text),30) v from generate_series(1,120000)"); L.psql("drop table junk");
  const fin = at("after ~150MB filler WAL"); await L.sleep(15000); const fin2 = at("+15s (autovacuum on junk drop etc.)");
  console.log(`  verdict (mitigation): heap ${fin2.heap === 0 ? "PASS" : "FAIL"}  WAL ${fin2.wal === 0 ? "PASS" : "FAIL"}`);
}

// ---- D: credential security + Code-node sandbox ----
async function groupD() {
  console.log("\n######## D1: credential storage, wrong/rotated key");
  await L.stackUp({ n8nEnv: { N8N_LOG_LEVEL: "info" } });
  const m = L.markers("cred"), c = await L.mkCred(m.refresh);
  const row = L.psql("select substr(data,1,14), length(data) from credentials_entity");
  console.log("  credentials_entity.data prefix|length:", row, "(CryptoJS 'U2FsdGVkX1' = 'Salted__' AES envelope)");
  const dump = L.dumpScan(m), raw = (L.psql("checkpoint"), L.pgRawScan(m)), fs = L.fsScan(m);
  console.log(`  refresh-like secret plaintext hits: pg_dump=${dump.refresh} raw PGDATA=${raw.refresh} (WAL incl.) n8n fs=${fs.refresh}   => ${dump.refresh + raw.refresh + fs.refresh === 0 ? "PASS (not plaintext)" : "FAIL"}`);
  const dec = L.n8nExec("n8n", "export:credentials", "--all", "--decrypted");
  console.log(`  export:credentials --decrypted (right key) contains the secret: ${dec.includes(m.refresh)}  (shows reversible encryption; anyone with key+DB can read)`);
  // credential in use, saved execution (default settings): does the secret appear in execution data / logs?
  const w = await L.deploy(mainWf({ name: "cu", path: "p-cu", settings: {}, credId: c.id }));
  const m2 = { ...m, msg: L.markers("cu").msg, lease: L.markers("cu").lease };
  await L.fire("p-cu", m2, 2); await L.sleep(4000);
  const d2 = L.dumpScan(m2), lg = L.logScan(m2);
  console.log(`  saved execution (default settings, cred used): refresh in execution data=${d2.refresh}, lease=${d2.lease} (lease is an expression value, so it IS stored), refresh in logs=${lg.refresh}   => credential value ${d2.refresh + lg.refresh === 0 ? "PASS (not in saved executions/logs)" : "FAIL"}`);
  const ew = await L.deploy(mainWf({ name: "cuf", path: "p-cuf", settings: {}, credId: c.id, endpoint: "fail" })); await L.fire("p-cuf", m2, 1); await L.sleep(4000);
  const d3 = L.dumpScan(m2); console.log(`  saved FAILED execution (upstream 500): refresh in execution data=${d3.refresh}  => ${d3.refresh === 0 ? "PASS" : "FAIL"}`);
  // wrong key, config file still holds the original key
  L.dc(["stop", "n8n"]);
  await L.stackUp({ n8nEnv: {}, key: "WRONGKEY".repeat(4), fresh: false, tries: 12 }).catch((e) => console.log("  (wrong key start failed to become ready within timeout)"));
  const lg1 = L.dc(["logs", "--no-color", "--tail", "40", "n8n"]);
  console.log("  wrong key, config file still has right key -> log lines:", lg1.split("\n").filter((l) => /mismatch|encryption|exit|error/i.test(l)).slice(-3).join(" | ") || "(none)", " container:", L.dc(["ps", "-a", "--format", "{{.Status}}", "n8n"]).trim());
}
async function groupD2() {
  // wrong key with NO config file, then restore
  L.dc(["stop", "n8n"]);
  execFileSync("docker", ["run", "--rm", "--entrypoint", "sh", "-v", "n8n-retention_n8n_data:/v", "n8nio/n8n:3.4.4", "-c", "rm -f /v/config"]);
  await L.stackUp({ n8nEnv: {}, key: "WRONGKEY".repeat(4), fresh: false, tries: 12 }); 
  await L.login().catch(() => {});
  const r = await L.fire("p-cu", L.markers("wk"), 1);
  await L.sleep(4000);
  console.log("  wrong key, config removed: n8n started; webhook:", r[0].status, "| last execution:", L.psql("select status from execution_entity order by id desc limit 1"));
  const ex = L.psql("select data from execution_data order by \"executionId\" desc limit 1");
  console.log("  error text in saved execution:", (ex.match(/Credentials could not be decrypted[^"]{0,60}|decrypt[^"]{0,80}|Mismatching[^"]{0,60}/i) || ["(not found)"])[0]);
  console.log("  credential row still intact (len):", L.psql("select length(data) from credentials_entity"));
  L.dc(["stop", "n8n"]);
  execFileSync("docker", ["run", "--rm", "--entrypoint", "sh", "-v", "n8n-retention_n8n_data:/v", "n8nio/n8n:3.4.4", "-c", "rm -f /v/config"]);
  await L.stackUp({ n8nEnv: {}, fresh: false });
  const m = { refresh: "" }; const ok = L.n8nExec("n8n", "export:credentials", "--all", "--decrypted");
  console.log("  restored original key: credential decrypts again:", /"value": ?"REFRESHMARK_cred_/.test(ok));
}
async function groupD3() {
  for (const [label, env] of [["DEFAULT env (N8N_BLOCK_ENV_ACCESS_IN_NODE default, task runner internal)", {}], ["N8N_BLOCK_ENV_ACCESS_IN_NODE=false", { N8N_BLOCK_ENV_ACCESS_IN_NODE: "false" }]]) {
    console.log(`\n######## D3: Code node / expression / file-node probes: ${label}`);
    await L.stackUp({ n8nEnv: env });
    await L.deploy(probeWf({ name: "probe", path: "probe" }));
    const r = await fetch(`${L.N8N}/webhook/probe`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = null; }
    const o = Array.isArray(j) ? j[0] : j;
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) console.log(`  ${String(v).startsWith("BLOCKED") || String(v).startsWith("no output") ? "blocked " : "ALLOWED "} ${k.padEnd(52)} ${v}`);
    else console.log("  probe response:", r.status, t.slice(0, 400));
  }
}

if (on("A")) await groupA();
if (on("B")) await groupB();
if (on("C")) await groupC();
if (on("H")) await groupH();
if (on("I")) await groupI();
if (on("L")) await groupL();
if (on("P")) await groupP();
if (on("D")) { await groupD(); await groupD2(); await groupD3(); }
summary();
mock.close(); process.exit(0);
