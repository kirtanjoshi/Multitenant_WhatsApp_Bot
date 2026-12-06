// One-shot: bring up n8n (docker compose), set up owner, import+activate workflows, run Q1-Q3 evidence, scan n8n DB.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, readFileSync, mkdirSync, copyFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { startAll, issueContext, advanceClock, state, REFRESH, PORTS } from "./stubs.mjs";
import { build } from "./workflows.mjs";

const dir = import.meta.dirname, N8N = "http://127.0.0.1:5681", EMAIL = "poc@example.com";
if (!existsSync(`${dir}/.env`)) {
  const r = (n) => randomBytes(n).toString("hex");
  writeFileSync(`${dir}/.env`, `N8N_ENCRYPTION_KEY=${r(24)}\nN8N_OWNER_PASSWORD=Aa1-${r(9)}\nSTUB_SECRET=${r(24)}\n`);
}
const env = Object.fromEntries(readFileSync(`${dir}/.env`, "utf8").split("\n").filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
process.env.STUB_SECRET = env.STUB_SECRET;
const dc = (...a) => execFileSync("docker", ["compose", ...a], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

// ---------- n8n REST (internal API, owner session cookie) ----------
let cookie = "";
async function api(method, path, body) {
  const r = await fetch(N8N + path, { method, headers: { "content-type": "application/json", cookie }, body: body && JSON.stringify(body) });
  const sc = r.headers.getSetCookie?.().find((c) => c.startsWith("n8n-auth")); if (sc) cookie = sc.split(";")[0];
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 300)}`);
  return j.data ?? j;
}
async function waitN8n() { for (let i = 0; i < 60; i++) { try { if ((await fetch(`${N8N}/rest/settings`)).ok) return; } catch {} await new Promise((r) => setTimeout(r, 3000)); } throw new Error("n8n not ready"); }
async function bootstrap() {
  dc("up", "-d"); await waitN8n();
  try { await api("POST", "/rest/owner/setup", { email: EMAIL, firstName: "Poc", lastName: "User", password: env.N8N_OWNER_PASSWORD }); } catch (e) { if (!/400|already/i.test(e.message)) throw e; }
  await api("POST", "/rest/login", { emailOrLdapLoginId: EMAIL, password: env.N8N_OWNER_PASSWORD });
}
async function importAll() {
  for (const c of await api("GET", "/rest/credentials")) await api("DELETE", `/rest/credentials/${c.id}`);
  for (const w of (await api("GET", "/rest/workflows")).data ?? (await api("GET", "/rest/workflows"))) { try { await api("POST", `/rest/workflows/${w.id}/deactivate`, {}); } catch {} await api("DELETE", `/rest/workflows/${w.id}`).catch(() => api("POST", `/rest/workflows/${w.id}/archive`, {}).then(() => api("DELETE", `/rest/workflows/${w.id}`))); }
  // credential holds only an EXPRESSION template, no secret: header value is resolved per execution
  const cred = await api("POST", "/rest/credentials", { name: "per-exec-header", type: "httpHeaderAuth", data: { name: "Authorization", value: "=Bearer {{ $json.body.lease }}" } });
  mkdirSync(`${dir}/workflows`, { recursive: true });
  for (const [name, def] of Object.entries(build(cred.id))) {
    const w = await api("POST", "/rest/workflows", def);
    await api("POST", `/rest/workflows/${w.id}/activate`, { versionId: w.versionId ?? w.activeVersionId });
    const exported = await api("GET", `/rest/workflows/${w.id}`);
    const { id, versionId, activeVersionId, activeVersion, createdAt, updatedAt, shared, homeProject, tags, ...clean } = exported;
    writeFileSync(`${dir}/workflows/${name}.json`, JSON.stringify(clean, null, 2));
  }
}

// ---------- test harness ----------
const results = [];
const check = (id, ok, detail) => { results.push([id, ok]); console.log(`${ok ? "PASS" : "FAIL"} ${id}${detail ? "  | " + detail : ""}`); };
const short = (o) => JSON.stringify(o).replace(/[A-Za-z0-9_-]{40,}\.[A-Za-z0-9_-]{20,}/g, "<token>").slice(0, 230);
async function hook(path, body) { const r = await fetch(`${N8N}/webhook/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; } return { status: r.status, body: j }; }
const cp = async (path, body) => { const r = await fetch(`http://127.0.0.1:${PORTS.cp}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
const mcpText = (r) => { try { return r.body.content?.[0]?.text ?? null; } catch { return null; } };

async function execText(wfName) { // latest saved execution of a workflow, raw (flatted) text
  const l = (await api("GET", "/rest/executions?limit=100")).results.find((e) => e.workflowName === wfName);
  return l ? (await api("GET", `/rest/executions/${l.id}`)).data : "";
}
async function q1() {
  console.log("\n=== Q1: dynamic per-user MCP ===");
  const A = issueContext("A"), B = issueContext("B");
  const a = await hook("q1-mcp-client", { contextToken: A, integrationId: "alpha" });
  const b = await hook("q1-mcp-client", { contextToken: B, integrationId: "beta" });
  console.log("  A->alpha:", short(a.body)); console.log("  B->beta :", short(b.body));
  const okA = mcpText(a)?.server === "alpha" && mcpText(a)?.forUser === "A", okB = mcpText(b)?.server === "beta" && mcpText(b)?.forUser === "B";
  check("Q1a MCP Client node: endpoint URL expression + header credential expression, per execution, same node/credential", okA && okB);
  const mix = await Promise.all(Array.from({ length: 8 }, (_, i) => hook("q1-mcp-client", i % 2 ? { contextToken: B, integrationId: "beta" } : { contextToken: A, integrationId: "alpha" })));
  check("Q1a concurrent 8 mixed A/B executions: no cross-bleed", mix.every((r, i) => mcpText(r)?.server === (i % 2 ? "beta" : "alpha")), mix.map((r) => mcpText(r)?.server).join(","));
  const x = await hook("q1-mcp-client", { contextToken: A, integrationId: "beta" });
  console.log("  A->beta (not owned):", short(x.body));
  check("Q1a user A cannot obtain beta endpoint/token (lease denied upstream)", !mcpText(x)?.server);
  const t = await hook("q1-mcp-tool", { contextToken: A, integrationId: "alpha" });
  console.log("  MCP Client Tool via Tool Executor:", short(t.body));
  const tb = JSON.stringify(t.body);
  check("Q1a MCP Client TOOL node (standalone via Tool Executor): per-exec endpoint+header", tb.includes('alpha') && tb.includes('forUser'));
  const n = await hook("q1-mcp-noauth", { contextToken: A, integrationId: "alpha" });
  console.log("  endpoint-expression, auth=none:", short(n.body.error ?? n.body.content ?? n.body));
  check("Q1a control: auth=none with per-exec endpoint -> server 401 (no way to set a header per execution except via a credential)", !mcpText(n)?.server && (await execText("q1-mcp-client-noauth")).includes("Authentication failed"));
  const g = (c, toolId, args) => hook("q1-gateway", { contextToken: c, toolId, args });
  const g1 = await g(A, "alpha.list_projects", { limit: 1 }), g2 = await g(B, "beta.list_projects", {}), g3 = await g(A, "beta.list_projects", {}), g4 = await g(A, "alpha.list_projects", { limit: 999 }), g5 = await g(A, "alpha.delete_all", {});
  console.log("  gateway A alpha:", short(g1.body)); console.log("  gateway B beta :", short(g2.body));
  check("Q1b gateway routes alpha for A and beta for B (namespaced ids)", g1.body.result?.server === "alpha" && g1.body.result.projects.length === 1 && g2.body.result?.server === "beta");
  check("Q1b gateway: A cannot call beta.* (UNKNOWN_TOOL 404)", g3.status === 404 && g3.body.error === "UNKNOWN_TOOL");
  check("Q1b gateway: ajv rejects limit=999 (400 INVALID_ARGS)", g4.status === 400 && g4.body.error === "INVALID_ARGS", g4.body.details);
  check("Q1b gateway: tool outside allowlist rejected", g5.status === 404);
}

async function q2() {
  console.log("\n=== Q2: per-user credential isolation ===");
  const A = issueContext("A"), B = issueContext("B");
  const a = await hook("q2-gmail", { contextToken: A, integrationId: "gmail-A" }), b = await hook("q2-gmail", { contextToken: B, integrationId: "gmail-B" });
  console.log("  A:", short(a.body)); console.log("  B:", short(b.body));
  check("Q2 user A gets only A's mailbox", a.status === 200 && a.body.user === "A" && JSON.stringify(a.body).includes("A: invoice") && !JSON.stringify(a.body).includes("merger"));
  check("Q2 user B gets only B's mailbox", b.status === 200 && b.body.user === "B");
  const cross = await hook("q2-gmail", { contextToken: A, integrationId: "gmail-B" });
  console.log("  A context -> gmail-B:", short(cross.body), cross.status);
  check("Q2 A's context cannot lease B's integration (stub 403)", cross.status === 403 && cross.body.error === "INTEGRATION_NOT_OWNED" && !JSON.stringify(cross.body).includes("merger"));
  const forged = await hook("q2-gmail", { contextToken: A.slice(0, -3) + "abc", integrationId: "gmail-A" });
  check("Q2 tampered contextToken rejected (401)", forged.status === 401, short(forged.body));
  const lease = state.leases.find((l) => l.userId === "A" && l.integrationId === "gmail-A").lease;
  const direct = (l) => fetch(`http://127.0.0.1:${PORTS.gmail}/gmail/messages`, { headers: { authorization: `Bearer ${l}` } }).then(async (r) => [r.status, await r.json()]);
  check("Q2 fresh lease works directly against API", (await direct(lease))[0] === 200);
  check("Q2 ctx token is not accepted as a lease (kind separation)", (await direct(A))[0] === 401);
  advanceClock(31_000);
  const [st, body] = await direct(lease);
  check("Q2 expired lease rejected after 31s (TTL 30s)", st === 401 && body.error === "EXPIRED_LEASE");
  const after = await hook("q2-gmail", { contextToken: A, integrationId: "gmail-A" });
  check("Q2 new lease via n8n still works (ctx token TTL 1h)", after.status === 200);
}

async function q3() {
  console.log("\n=== Q3: approval enforcement ===");
  const A = issueContext("A"), B = issueContext("B");
  const args = { to: "bob@example.com", body: "Hi Bob, confirmed for Friday." };
  const req = (c, a = args) => hook("q3-request", { contextToken: c, toolId: "send_reply", args: a });
  const confirm = (c, id, a = args) => hook("q3-confirm", { contextToken: c, approvalId: id, args: a });
  const sentBefore = state.sent.length;
  const r1 = await req(A);
  console.log("  request:", short(r1.body));
  check("Q3 policy says approval required -> n8n created approval + preview (digest, 10min expiry)", r1.status === 200 && r1.body.approvalId && r1.body.preview && r1.body.digest && Date.parse(r1.body.expiresAt) - Date.now() > 9 * 60e3);
  check("Q3 nothing sent before confirm", state.sent.length === sentBefore);
  const id = r1.body.approvalId;
  const noApproval = await confirm(A, undefined), fake = await confirm(A, "apr_doesnotexist");
  check("Q3 execute without approval rejected AT THE STUB (no id -> 404 APPROVAL_NOT_FOUND)", noApproval.status === 404 && noApproval.body.error === "APPROVAL_NOT_FOUND", short(noApproval.body));
  check("Q3 execute with fabricated approval id rejected at stub", fake.status === 404);
  const other = await confirm(B, id);
  check("Q3 another user's approval id rejected (403 APPROVAL_NOT_OWNED)", other.status === 403 && other.body.error === "APPROVAL_NOT_OWNED", short(other.body));
  const altered = await confirm(A, id, { ...args, to: "evil@example.com" });
  check("Q3 altered payload rejected (digest mismatch 409)", altered.status === 409 && altered.body.error === "PAYLOAD_DIGEST_MISMATCH", short(altered.body));
  check("Q3 still nothing sent by failed attempts", state.sent.length === sentBefore);
  const ok = await confirm(A, id);
  console.log("  confirm:", short(ok.body));
  check("Q3 valid confirm executes exactly once (downstream write happened)", ok.status === 200 && ok.body.sent === true && state.sent.length === sentBefore + 1);
  const reuse = await confirm(A, id);
  check("Q3 reuse of consumed approval rejected (409 APPROVAL_ALREADY_USED)", reuse.status === 409 && reuse.body.error === "APPROVAL_ALREADY_USED" && state.sent.length === sentBefore + 1, short(reuse.body));
  // atomic single-use under concurrency (direct to stub)
  const r2 = await req(A, { ...args, body: "race" });
  const race = await Promise.all(Array.from({ length: 5 }, () => cp("/approvals/consume", { contextToken: A, approvalId: r2.body.approvalId, toolId: "send_reply", args: { ...args, body: "race" } })));
  check("Q3 atomic single use: 5 parallel consumes -> exactly 1 success", race.filter((x) => x.status === 200).length === 1, race.map((x) => x.status).join(","));
  // expiry
  const r3 = await req(A, { ...args, body: "expire" });
  advanceClock(10 * 60e3 + 1000);
  const exp = await confirm(A, r3.body.approvalId, { ...args, body: "expire" });
  check("Q3 expired approval rejected (410 APPROVAL_EXPIRED) after 10 min", exp.status === 410 && exp.body.error === "APPROVAL_EXPIRED", short(exp.body));
  // edited workflow skipping the approval step: downstream write API still demands a valid exec token
  const bp = (body) => hook("q3-bypass", body);
  const before = state.sent.length;
  const none = await bp({ args }), forged = await bp({ args, execToken: "eyJ1IjoiQSJ9.forged" });
  check("Q3 bypass workflow (no approval step), no token: write API rejects 401", none.status === 401 && none.body.error === "EXEC_TOKEN_REQUIRED", short(none.body));
  check("Q3 bypass workflow, forged token: write API rejects", forged.status === 401 || forged.status === 403, short(forged.body));
  const r4 = await req(A, { ...args, body: "replay" });
  const tok = (await cp("/approvals/consume", { contextToken: A, approvalId: r4.body.approvalId, toolId: "send_reply", args: { ...args, body: "replay" } })).body.executionToken;
  const wrongPayload = await bp({ args: { ...args, to: "evil@example.com" }, execToken: tok });
  check("Q3 bypass with a REAL exec token but different payload: rejected (digest)", wrongPayload.status === 403 && wrongPayload.body.error === "PAYLOAD_DIGEST_MISMATCH", short(wrongPayload.body));
  const good = await bp({ args: { ...args, body: "replay" }, execToken: tok }), replay = await bp({ args: { ...args, body: "replay" }, execToken: tok });
  check("Q3 exec token works once (approved payload), replay rejected", good.status === 200 && replay.status === 403, `${good.status}/${replay.status}`);
  check("Q3 writes performed during bypass attempts = only the single approved one", state.sent.length === before + 1);
}

async function dbScan() {
  console.log("\n=== n8n storage scan (credentials + executions) ===");
  mkdirSync(`${dir}/.tmp`, { recursive: true });
  for (const f of ["database.sqlite", "database.sqlite-wal"]) { try { execFileSync("docker", ["cp", `n8n-mcp-creds-n8n-1:/home/node/.n8n/${f}`, `${dir}/.tmp/${f}`]); } catch {} }
  const raw = ["database.sqlite", "database.sqlite-wal"].filter((f) => existsSync(`${dir}/.tmp/${f}`)).map((f) => readFileSync(`${dir}/.tmp/${f}`));
  const has = (s) => raw.some((b) => b.includes(Buffer.from(s)));
  check("scan: no gmail refresh tokens (rt_A_/rt_B_ values) anywhere in n8n sqlite", !Object.values(REFRESH).some(has) && !has("rt_A_") && !has("rt_B_"));
  const db = new DatabaseSync(`${dir}/.tmp/database.sqlite`, { readOnly: true });
  const creds = db.prepare("select name,type from credentials_entity").all();
  console.log("  credentials_entity rows:", JSON.stringify(creds));
  const execs = db.prepare("select count(*) c from execution_entity").get().c;
  const leaseHits = db.prepare("select count(*) c from execution_data where data like '%eyJ1Ijoi%' or data like '%eyJpIjoi%' or data like '%\"lease\"%'").get().c;
  console.log(`  executions saved: ${execs}; executions whose data contains a lease/ctx token: ${leaseHits}`);
  check("scan: credential store holds only the 1 header-auth template credential", creds.length === 1);
  const dec = JSON.parse(dc("exec", "-T", "n8n", "n8n", "export:credentials", "--all", "--decrypted").replace(/^[^[]*/, ""));
  console.log("  decrypted credential data:", JSON.stringify(dec.map((c) => c.data)));
  check("scan: decrypted credential is an expression template, not a token", dec.length === 1 && dec[0].data.value.startsWith("=Bearer {{"));
  console.log("  INFO short-lived lease/ctx tokens DO persist in saved executions (leases expire in 30s; set EXECUTIONS_DATA_SAVE_ON_SUCCESS=none or prune to avoid)");
}

await bootstrap();
const stop = await startAll();
try {
  await importAll();
  await q1(); await q2(); await q3(); await dbScan();
} finally { stop(); }
const failed = results.filter((r) => !r[1]);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
