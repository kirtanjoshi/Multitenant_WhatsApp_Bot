// Helpers: compose/docker wrappers, n8n REST, mock server, residue scanners.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import http from "node:http";

export const dir = import.meta.dirname, N8N = "http://127.0.0.1:5683", EMAIL = "retention@example.com";
const r = (n) => randomBytes(n).toString("hex");
if (!existsSync(`${dir}/.env`)) writeFileSync(`${dir}/.env`, `N8N_ENCRYPTION_KEY=${r(24)}\nN8N_OWNER_PASSWORD=Aa1-${r(9)}\nPG_PASSWORD=${r(12)}\n`);
export const env = Object.fromEntries(readFileSync(`${dir}/.env`, "utf8").split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
export const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

let pgEnv = {};
export const dc = (args, opts = {}) => execFileSync("docker", ["compose", ...args], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 30, env: { ...process.env, ...pgEnv }, stdio: ["ignore", "pipe", "pipe"], ...opts });
export const psql = (sql) => dc(["exec", "-T", "postgres", "psql", "-U", "n8n", "-d", "n8n", "-At", "-F", "|", "-c", sql]).trim();
export const n8nExec = (...a) => dc(["exec", "-T", "n8n", ...a]);
export const logs = () => dc(["logs", "--no-color"]);

/** Fresh stack: wipe volumes, write scenario env, start, set up owner, log in. */
export async function stackUp({ n8nEnv = {}, pg = {}, key = env.N8N_ENCRYPTION_KEY, fresh = true, tries = 80 } = {}) {
  pgEnv = pg;
  writeFileSync(`${dir}/.scenario.env`, Object.entries({ N8N_ENCRYPTION_KEY: key, ...n8nEnv }).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  if (fresh) dc(["down", "-v", "--remove-orphans"]);
  dc(["up", "-d"]);
  await waitN8n(tries);
  // no pglz compression for execution_data: keeps raw-file grep a reliable detector (compressed rows would hide residue)
  if (fresh) psql('alter table execution_data alter column data set storage external; alter table execution_data alter column "workflowData" set storage external');
  if (fresh) { await api("POST", "/rest/owner/setup", { email: EMAIL, firstName: "Ret", lastName: "User", password: env.N8N_OWNER_PASSWORD }); }
  await login();
}
export async function waitN8n(tries = 80) { for (let i = 0; i < tries; i++) { try { if ((await fetch(`${N8N}/healthz/readiness`)).ok) return; } catch {} await sleep(3000); } throw new Error("n8n not ready"); }
let cookie = "";
export async function login() { cookie = ""; await api("POST", "/rest/login", { emailOrLdapLoginId: EMAIL, password: env.N8N_OWNER_PASSWORD }); }
export async function api(method, path, body) {
  const res = await fetch(N8N + path, { method, headers: { "content-type": "application/json", cookie }, body: body && JSON.stringify(body) });
  const sc = res.headers.getSetCookie?.().find((c) => c.startsWith("n8n-auth")); if (sc) cookie = sc.split(";")[0];
  const t = await res.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${t.slice(0, 300)}`);
  return j.data ?? j;
}
export const mkCred = (refresh) => api("POST", "/rest/credentials", { name: "refresh-like", type: "httpHeaderAuth", data: { name: "X-Refresh", value: refresh } });
export async function deploy(def, { activate = true } = {}) {
  const w = await api("POST", "/rest/workflows", def);
  if (activate) { await api("POST", `/rest/workflows/${w.id}/activate`, { versionId: w.versionId ?? w.activeVersionId }); await sleep(1500); }
  return w;
}

// ---- mock upstream (what the HTTP node calls); records received headers to prove the secrets were really sent ----
export const seen = { auth: new Set(), refresh: new Set(), bodies: 0 };
export function startMock() {
  const s = http.createServer((q, res) => {
    let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => {
      if (q.headers.authorization) seen.auth.add(q.headers.authorization.replace("Bearer ", ""));
      if (q.headers["x-refresh"]) seen.refresh.add(q.headers["x-refresh"]);
      if (b) seen.bodies++;
      if (q.url === "/slow") return setTimeout(() => res.end('{"ok":true}'), 120000);
      if (q.url === "/fail") { res.statusCode = 500; return res.end('{"error":"upstream boom"}'); }
      res.setHeader("content-type", "application/json"); res.end('{"ok":true}');
    });
  });
  s.listen(5684, "0.0.0.0"); return s;
}

// ---- markers & webhook ----
export const markers = (tag) => ({ tag, msg: `MSGMARK_${tag}_${r(6)}`, lease: `LEASEMARK_${tag}_${r(6)}`, refresh: `REFRESHMARK_${tag}_${r(6)}` });
export async function fire(path, m, n = 1) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const res = await fetch(`${N8N}/webhook/${path}`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ event: "message", payload: { from: "9779800000000@c.us", body: m.msg }, lease: m.lease }) });
    out.push({ status: res.status, text: await res.text() });
  }
  return out;
}
export const countIn = (hay, needle) => (needle ? hay.split(needle).length - 1 : 0);

// ---- scanners: each returns { msg, lease, refresh } counts (and optionally detail) ----
const keys = ["msg", "lease", "refresh"];
export const sum3 = (m, f) => Object.fromEntries(keys.map((k) => [k, f(m[k])]));
export function dumpScan(m) {
  const dump = dc(["exec", "-T", "postgres", "pg_dump", "-U", "n8n", "n8n"]);
  const byTable = {}; let tbl = "";
  for (const line of dump.split("\n")) {
    const c = line.match(/^COPY public\.(\w+)/); if (c) tbl = c[1];
    for (const k of keys) { const n = countIn(line, m[k]); if (n) ((byTable[tbl] ??= {})[k] = (byTable[tbl][k] ?? 0) + n); }
  }
  const tot = sum3(m, (x) => countIn(dump, x));
  return { ...tot, byTable };
}
const FS_DIRS = ["/home/node", "/tmp", "/var/tmp", "/run", "/root"];
function grepCounts(service, dirs, m) {
  const res = {};
  for (const k of keys) {
    let o = ""; try { o = dc(["exec", "-T", service, "sh", "-c", `grep -rFo -- '${m[k]}' ${dirs.join(" ")} 2>/dev/null | cut -d: -f1 | sort | uniq -c`]); } catch { /* grep exit 1 = no match */ }
    res[k] = o.trim().split("\n").filter(Boolean).map((l) => { const [, n, f] = l.trim().match(/^(\d+)\s+(.*)$/); return [f, +n]; });
  }
  return res;
}
const tot = (list) => list.reduce((a, [, n]) => a + n, 0);
export function fsScan(m) { const g = grepCounts("n8n", FS_DIRS, m); return { ...sum3(m, (x) => 0), ...Object.fromEntries(keys.map((k) => [k, tot(g[k])])), files: g }; }
let relMap = null;
export const refreshRelMap = () => { relMap = Object.fromEntries(psql("select pg_relation_filepath(c.oid), coalesce(p.relname||'(toast)', c.relname) from pg_class c left join pg_class p on p.reltoastrelid=c.oid where c.relkind in ('r','t','i','m') and pg_relation_filepath(c.oid) is not null").split("\n").map((l) => l.split("|"))); };
function label(f) {
  const rel = f.replace("/var/lib/postgresql/data/", "");
  if (rel.startsWith("pg_wal/")) return "WAL";
  if (rel.startsWith("base/")) { const key = rel.replace(/\.\d+$/, "").replace(/_(fsm|vm)$/, ""); return "heap:" + (relMap?.[key] ?? "?"); }
  return "other:" + rel.split("/")[0];
}
/** Raw PGDATA bytes (heap pages incl. dead tuples, WAL). Returns totals plus by-location counts. */
export function pgRawScan(m) {
  refreshRelMap();
  const g = grepCounts("postgres", ["/var/lib/postgresql/data"], m);
  const loc = {};
  for (const k of keys) for (const [f, n] of g[k]) { const l = label(f); ((loc[l] ??= {})[k] = (loc[l][k] ?? 0) + n); }
  return { ...Object.fromEntries(keys.map((k) => [k, tot(g[k])])), loc };
}
export const logScan = (m) => { const l = logs(); return { ...sum3(m, (x) => countIn(l, x)) }; };
export const fmt = (c) => `${c.msg}/${c.lease}/${c.refresh}`;
export const zero = (c) => c.msg + c.lease + c.refresh === 0;
export const qlist = (sql) => psql(sql);

/** One grep pass over PGDATA for many marker strings; splits hits into heap / WAL / other. */
export function pgRawMulti(strings) {
  refreshRelMap();
  const pat = strings.map((s) => `-e '${s}'`).join(" ");
  let o = ""; try { o = dc(["exec", "-T", "postgres", "sh", "-c", `grep -rFo ${pat} /var/lib/postgresql/data 2>/dev/null | cut -d: -f1 | sort | uniq -c`]); } catch { /* none */ }
  const out = { heap: 0, wal: 0, other: 0, files: [] };
  for (const l of o.trim().split("\n").filter(Boolean)) {
    const [, n, f] = l.trim().match(/^(\d+)\s+(.*)$/); const lb = label(f);
    out[lb === "WAL" ? "wal" : lb.startsWith("heap") ? "heap" : "other"] += +n; out.files.push(`${lb}x${n}`);
  }
  return out;
}
export const walCount = () => dc(["exec", "-T", "postgres", "sh", "-c", "ls /var/lib/postgresql/data/pg_wal | grep -c '^0'"]).trim();
