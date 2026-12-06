// Plain-Node stubs: 2 mock MCP servers, control-plane stub, mock Gmail-like API, mock write API.
// All run in ONE process (run.mjs) so tests can inspect state and share a fake clock.
import { createServer } from "node:http";
import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { z } from "zod";
import Ajv from "ajv";

export const PORTS = { alpha: 5701, beta: 5702, cp: 5703, gmail: 5704, write: 5705 };
const SECRET = process.env.STUB_SECRET || randomBytes(16).toString("hex");
const LEASE_TTL_S = 30, CTX_TTL_S = 3600, APPROVAL_TTL_MS = 10 * 60 * 1000, EXEC_TTL_S = 60;
let clockOffsetMs = 0;
export const now = () => Date.now() + clockOffsetMs;
export const advanceClock = (ms) => { clockOffsetMs += ms; };

// ---- signed tokens (kind-prefixed so a ctx token can never pass as a lease) ----
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const mac = (kind, body) => createHmac("sha256", SECRET).update(`${kind}:${body}`).digest("base64url");
export const sign = (kind, obj) => { const b = b64(obj); return `${b}.${mac(kind, b)}`; };
export function verify(kind, token) {
  const [b, s] = String(token || "").split(".");
  if (!b || !s) return null;
  const want = Buffer.from(mac(kind, b)), got = Buffer.from(s);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const obj = JSON.parse(Buffer.from(b, "base64url").toString());
  return obj.exp * 1000 > now() ? obj : { expired: true };
}
export const issueContext = (userId) => sign("ctx", { u: userId, exp: Math.floor(now() / 1000) + CTX_TTL_S });

// ---- fake backend data. Refresh tokens live ONLY here (control plane), never in n8n ----
export const REFRESH = { "gmail-A": "rt_A_" + randomBytes(8).toString("hex"), "gmail-B": "rt_B_" + randomBytes(8).toString("hex") };
const INTEGRATIONS = {
  "gmail-A": { owner: "A" }, "gmail-B": { owner: "B" },
  alpha: { owner: "A", url: `http://host.docker.internal:${PORTS.alpha}/mcp`, directUrl: `http://127.0.0.1:${PORTS.alpha}/mcp`, tools: ["list_projects"] },
  beta: { owner: "B", url: `http://host.docker.internal:${PORTS.beta}/mcp`, directUrl: `http://127.0.0.1:${PORTS.beta}/mcp`, tools: ["list_projects"] },
};
const MAILBOX = { A: [{ id: "a1", subject: "A: invoice" }, { id: "a2", subject: "A: lunch" }], B: [{ id: "b1", subject: "B: secret merger" }] };
export const state = { leases: [], approvals: new Map(), sent: [], gmailHits: [] };

// ---- http helpers ----
const readJson = (req) => new Promise((ok) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { ok(JSON.parse(d || "{}")); } catch { ok({}); } }); });
const send = (res, code, obj) => { res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(obj)); };
const listen = (name, handler) => new Promise((ok) => { const s = createServer(async (req, res) => { try { await handler(req, res); } catch (e) { send(res, 500, { error: "INTERNAL", message: String(e.message) }); } }); s.listen(PORTS[name], "0.0.0.0", () => ok(s)); });
const bearer = (req) => (req.headers.authorization || "").replace(/^Bearer /, "");

// ---- lease ----
function issueLease(userId, integrationId) {
  const lease = sign("lease", { u: userId, i: integrationId, exp: Math.floor(now() / 1000) + LEASE_TTL_S });
  state.leases.push({ userId, integrationId, lease });
  return lease;
}
function authContext(body) {
  const c = verify("ctx", body.contextToken);
  if (!c) return { err: [401, "INVALID_CONTEXT_TOKEN"] };
  if (c.expired) return { err: [401, "EXPIRED_CONTEXT_TOKEN"] };
  return { userId: c.u };
}

// ---- mock MCP servers (stateless streamable HTTP, same tool name `list_projects`); auth = lease for that integration ----
function startMcp(name) {
  return listen(name, async (req, res) => {
    const l = verify("lease", bearer(req));
    if (!l || l.expired || l.i !== name) return send(res, 401, { error: "unauthorized" });
    const mcp = new McpServer({ name, version: "0.0.1" });
    mcp.registerTool("list_projects", { description: `Lists ${name} projects (read-only).`, inputSchema: { limit: z.number().int().min(1).max(50).optional() }, annotations: { readOnlyHint: true } },
      async ({ limit }) => ({ content: [{ type: "text", text: JSON.stringify({ server: name, forUser: l.u, projects: [`${name}-p1`, `${name}-p2`].slice(0, limit ?? 2) }) }] }));
    const t = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { t.close(); mcp.close(); });
    await mcp.connect(t);
    await t.handleRequest(req, res);
  });
}

// ---- MCP gateway (shape B): user -> integration -> allowed tool, namespaced id, ajv validation ----
const ajv = new Ajv({ strict: false });
const toolCache = new Map(); // integrationId -> Map(toolName -> {validate})
async function withClient(integ, id, userId, fn) {
  const c = new Client({ name: "gateway", version: "0.0.1" });
  await c.connect(new StreamableHTTPClientTransport(new URL(integ.directUrl), { requestInit: { headers: { Authorization: `Bearer ${issueLease(userId, id)}` } } }));
  try { return await fn(c); } finally { await c.close(); }
}
async function gatewayCall(userId, toolId, args) {
  const [integrationId, ...rest] = String(toolId || "").split("."), toolName = rest.join(".");
  const integ = INTEGRATIONS[integrationId];
  if (!integ?.tools || integ.owner !== userId || !integ.tools.includes(toolName)) return [404, { error: "UNKNOWN_TOOL", toolId }];
  return withClient(integ, integrationId, userId, async (c) => {
    if (!toolCache.has(integrationId)) toolCache.set(integrationId, new Map((await c.listTools()).tools.map((t) => [t.name, ajv.compile(t.inputSchema)])));
    const validate = toolCache.get(integrationId).get(toolName);
    if (!validate) return [404, { error: "UNKNOWN_TOOL", toolId }];
    if (!validate(args ?? {})) return [400, { error: "INVALID_ARGS", details: ajv.errorsText(validate.errors) }];
    const r = await c.callTool({ name: toolName, arguments: args ?? {} });
    return [200, { toolId, result: JSON.parse(r.content[0].text) }];
  });
}

// ---- approvals ----
const WRITE_TOOLS = new Set(["send_reply"]);
const argsSchema = ajv.compile({ type: "object", required: ["to", "body"], additionalProperties: false, properties: { to: { type: "string", maxLength: 200 }, body: { type: "string", maxLength: 2000 } } });
const digestOf = (userId, tool, args) => createHash("sha256").update(JSON.stringify([userId, tool, Object.fromEntries(Object.entries(args || {}).sort())])).digest("hex");

function consume(userId, { approvalId, toolId, args }) {
  const a = state.approvals.get(approvalId);
  if (!approvalId || !a) return [404, { error: "APPROVAL_NOT_FOUND" }];
  if (a.userId !== userId) return [403, { error: "APPROVAL_NOT_OWNED" }];
  if (a.status !== "pending") return [409, { error: "APPROVAL_ALREADY_USED", status: a.status }];
  if (a.expiresAt <= now()) { a.status = "expired"; return [410, { error: "APPROVAL_EXPIRED" }]; }
  if (a.digest !== digestOf(userId, toolId, args)) return [409, { error: "PAYLOAD_DIGEST_MISMATCH" }];
  a.status = "consumed"; // sync check-and-set = atomic in this single-threaded process; DB: UPDATE .. WHERE status='pending'
  return [200, { executionToken: sign("exec", { a: approvalId, u: userId, d: a.digest, exp: Math.floor(now() / 1000) + EXEC_TTL_S }) }];
}
function finalize(execToken, userId, toolId, args) {
  const t = verify("exec", execToken);
  if (!t || t.expired) return [401, { error: "INVALID_EXEC_TOKEN" }];
  const a = state.approvals.get(t.a);
  if (!a || a.status !== "consumed") return [409, { error: "EXEC_TOKEN_ALREADY_USED_OR_UNKNOWN" }];
  if (t.d !== digestOf(t.u, toolId, args)) return [409, { error: "PAYLOAD_DIGEST_MISMATCH" }];
  a.status = "executed";
  return [200, { ok: true, userId: t.u }];
}

async function controlPlane(req, res) {
  const url = req.url.split("?")[0], body = await readJson(req);
  if (url === "/internal/test/advance-clock") { advanceClock(body.ms); return send(res, 200, { ok: true }); }
  if (url === "/internal/approvals/finalize") { const [c, o] = finalize(body.execToken, null, body.toolId, body.args); return send(res, c, o); }
  const ctx = authContext(body);
  if (ctx.err) return send(res, ctx.err[0], { error: ctx.err[1] });
  const { userId } = ctx;
  if (url === "/internal/credentials/lease") {
    const integ = INTEGRATIONS[body.integrationId];
    if (!integ || integ.owner !== userId) return send(res, 403, { error: "INTEGRATION_NOT_OWNED" }); // same answer for unknown/foreign: no enumeration
    const out = { lease: issueLease(userId, body.integrationId), expiresInSeconds: LEASE_TTL_S };
    if (integ.url) out.mcpUrl = integ.url;
    return send(res, 200, out);
  }
  if (url === "/internal/mcp/call") { const [c, o] = await gatewayCall(userId, body.toolId, body.args); return send(res, c, o); }
  if (url === "/internal/policy/validate") {
    if (!WRITE_TOOLS.has(body.toolId)) return send(res, 404, { error: "UNKNOWN_TOOL" });
    if (!argsSchema(body.args)) return send(res, 400, { error: "INVALID_ARGS", details: ajv.errorsText(argsSchema.errors) });
    return send(res, 200, { allowed: true, requiresApproval: true, risk: "write" });
  }
  if (url === "/approvals") {
    if (!WRITE_TOOLS.has(body.toolId) || !argsSchema(body.args)) return send(res, 400, { error: "INVALID_TOOL_OR_ARGS" });
    const id = "apr_" + randomBytes(6).toString("hex");
    const rec = { id, userId, toolId: body.toolId, digest: digestOf(userId, body.toolId, body.args), status: "pending", expiresAt: now() + APPROVAL_TTL_MS };
    state.approvals.set(id, rec);
    return send(res, 200, { approvalId: id, digest: rec.digest, expiresAt: new Date(rec.expiresAt).toISOString(), preview: `Send reply to ${body.args.to}: "${body.args.body.slice(0, 80)}". Reply "confirm ${id}" within 10 min.` });
  }
  if (url === "/approvals/consume") { const [c, o] = consume(userId, body); return send(res, c, o); }
  send(res, 404, { error: "NOT_FOUND" });
}

// ---- mock Gmail-like API: only a valid, unexpired gmail lease; data for lease.userId only ----
async function gmail(req, res) {
  const l = verify("lease", bearer(req));
  if (!l) return send(res, 401, { error: "INVALID_LEASE" });
  if (l.expired) return send(res, 401, { error: "EXPIRED_LEASE" });
  if (!l.i.startsWith("gmail-")) return send(res, 403, { error: "WRONG_INTEGRATION" });
  state.gmailHits.push(l.u);
  send(res, 200, { user: l.u, messages: MAILBOX[l.u] });
}

// ---- mock write API (the real side effect). Demands a valid, single-use executed-approval token, checked by the control plane ----
async function writeApi(req, res) {
  const body = await readJson(req);
  const token = req.headers["x-exec-token"];
  if (!token) return send(res, 401, { error: "EXEC_TOKEN_REQUIRED" });
  const r = await fetch(`http://127.0.0.1:${PORTS.cp}/internal/approvals/finalize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ execToken: token, toolId: "send_reply", args: body }) });
  const out = await r.json();
  if (!r.ok) return send(res, r.status === 401 ? 401 : 403, out);
  state.sent.push({ userId: out.userId, body });
  send(res, 200, { sent: true });
}

export async function startAll() {
  const servers = await Promise.all([startMcp("alpha"), startMcp("beta"), listen("cp", controlPlane), listen("gmail", gmail), listen("write", writeApi)]);
  return () => servers.forEach((s) => s.close());
}
