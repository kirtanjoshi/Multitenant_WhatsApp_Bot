// Workflow builders. Markers are NEVER inside a workflow definition: they only arrive in the webhook body (or credential store).
const MOCK = "http://host.docker.internal:5684";
const webhook = (path, mode = "onReceived") => ({ name: "Webhook", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 0], webhookId: crypto.randomUUID(),
  parameters: { httpMethod: "POST", path, responseMode: mode, options: { rawBody: true } } });
// Reads the raw-body binary (like the real ingress) but tolerates pinned/manual runs without binary.
const raw = { name: "Raw", type: "n8n-nodes-base.code", typeVersion: 2, position: [200, 0], parameters: { jsCode:
  "let rawLen = 0; try { rawLen = (await this.helpers.getBinaryDataBuffer(0, 'data')).length; } catch (e) {}\n" +
  "const b = $json.body || {}; return [{ json: { text: b.payload?.body, lease: b.lease, rawLen } }];" } };
const call = (credId, endpoint) => ({ name: "Call", type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: [400, 0],
  credentials: { httpHeaderAuth: { id: credId, name: "refresh-like" } },
  parameters: { method: "POST", url: `${MOCK}/${endpoint}`, authentication: "genericCredentialType", genericAuthType: "httpHeaderAuth",
    sendHeaders: true, headerParameters: { parameters: [{ name: "Authorization", value: "={{ 'Bearer ' + $json.lease }}" }] },
    sendBody: true, specifyBody: "json", jsonBody: "={{ JSON.stringify({ text: $json.text }) }}", options: {} } });
const link = (a, b) => ({ [a]: { main: [[{ node: b, type: "main", index: 0 }]] } });

/** Main flow: Webhook -> Raw -> Call(HTTP with lease header + credential). */
export function mainWf({ name, path, settings = {}, credId, endpoint = "ok" }) {
  return { name, nodes: [webhook(path), raw, call(credId, endpoint)], connections: { ...link("Webhook", "Raw"), ...link("Raw", "Call") }, settings: { executionOrder: "v1", ...settings } };
}
/** Parent calls a sub-workflow via Execute Workflow; sub does the HTTP call. */
export function parentWf({ name, path, settings, subId }) {
  const sub = { name: "Sub", type: "n8n-nodes-base.executeWorkflow", typeVersion: 1.2, position: [400, 0],
    parameters: { source: "database", workflowId: { __rl: true, value: subId, mode: "id" }, mode: "once", options: { waitForSubWorkflow: true } } };
  return { name, nodes: [webhook(path), raw, sub], connections: { ...link("Webhook", "Raw"), ...link("Raw", "Sub") }, settings: { executionOrder: "v1", ...settings } };
}
export function subWf({ name, settings = {}, credId }) {
  const trig = { name: "Trigger", type: "n8n-nodes-base.executeWorkflowTrigger", typeVersion: 1.1, position: [0, 0], parameters: { inputSource: "passthrough" } };
  const c = { ...call(credId, "ok"), position: [200, 0] };
  return { name, nodes: [trig, c], connections: link("Trigger", "Call"), settings: { executionOrder: "v1", ...settings } };
}
export function errorWf({ name, settings = {} }) {
  const t = { name: "Err", type: "n8n-nodes-base.errorTrigger", typeVersion: 1, position: [0, 0], parameters: {} };
  const n = { name: "NoOp", type: "n8n-nodes-base.noOp", typeVersion: 1, position: [200, 0], parameters: {} };
  return { name, nodes: [t, n], connections: link("Err", "NoOp"), settings: { executionOrder: "v1", ...settings } };
}
/** Probe flow for Code-node / expression / file-node sandbox checks. Returns results in the webhook response. */
export function probeWf({ name, path }) {
  const probes = [
    ["process.env.N8N_ENCRYPTION_KEY", "process.env.N8N_ENCRYPTION_KEY"],
    ["$env.N8N_ENCRYPTION_KEY", "$env.N8N_ENCRYPTION_KEY"],
    ["$env.DB_POSTGRESDB_PASSWORD", "$env.DB_POSTGRESDB_PASSWORD"],
    ["require('fs').readFileSync(n8n config)", "require('fs').readFileSync('/home/node/.n8n/config','utf8')"],
    ["require('child_process')", "require('child_process').execSync('id').toString()"],
    ["require('crypto')", "require('crypto').randomBytes(4).toString('hex')"],
    ["require('os').hostname()", "require('os').hostname()"],
    ["typeof process", "typeof process"],
    ["Function-constructor escape to process.env", "(function(){}).constructor('return process.env.N8N_ENCRYPTION_KEY')()"],
    ["fetch internal postgres:5432 (egress)", "(await fetch('http://postgres:5432').then(r=>'reached',e=>'refused:'+String(e.cause?.code||e.message)))"],
  ];
  const code = "const out = {};\n" + probes.map(([k, ex]) =>
    `try { const v = ${ex}; out[${JSON.stringify(k)}] = 'ALLOWED len=' + String(v ?? '').length; } catch (e) { out[${JSON.stringify(k)}] = 'BLOCKED: ' + String(e.message).slice(0, 90); }`).join("\n") +
    "\nreturn [{ json: out }];";
  const codeNode = { name: "Probe", type: "n8n-nodes-base.code", typeVersion: 2, position: [200, 0], parameters: { jsCode: code } };
  const setEnv = { name: "ExprEnv", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [400, 0], onError: "continueRegularOutput",
    parameters: { assignments: { assignments: [{ id: "a1", name: "k", value: "={{ $env.N8N_ENCRYPTION_KEY }}", type: "string" }] }, options: {} } };
  const rf = (nm, p, x) => ({ name: nm, type: "n8n-nodes-base.readWriteFile", typeVersion: 1, position: [600 + x, 0], onError: "continueRegularOutput", parameters: { operation: "read", fileSelector: p, options: {} } });
  const ec = { name: "ExecCmd", type: "n8n-nodes-base.executeCommand", typeVersion: 1, position: [1000, 0], onError: "continueRegularOutput", parameters: { command: "id" } };
  const collect = { name: "Collect", type: "n8n-nodes-base.code", typeVersion: 2, position: [1200, 0], parameters: { jsCode:
    "const o = $('Probe').first().json;\n" +
    "const pick = (n) => { try { const it = $(n).all(); return it.length ? 'ALLOWED (item returned)' : 'no output'; } catch (e) { return 'BLOCKED/none: ' + String(e.message).slice(0, 80); } };\n" +
    "o['Set node expression $env.N8N_ENCRYPTION_KEY'] = (() => { try { const v = $('ExprEnv').first().json.k; return v ? 'ALLOWED len=' + v.length : 'BLOCKED/empty'; } catch (e) { return 'BLOCKED: ' + String(e.message).slice(0, 80); } })();\n" +
    "o['ReadWriteFile /home/node/.n8n/config'] = pick('RF1'); o['ReadWriteFile /etc/passwd'] = pick('RF2'); o['ExecuteCommand node'] = pick('ExecCmd');\n" +
    "return [{ json: o }];" } };
  const nodes = [webhook(path, "lastNode"), codeNode, setEnv, rf("RF1", "/home/node/.n8n/config", 0), rf("RF2", "/etc/passwd", 100), ec, collect];
  return { name, nodes, connections: { ...link("Webhook", "Probe"), ...link("Probe", "ExprEnv"), ...link("ExprEnv", "RF1"), ...link("RF1", "RF2"), ...link("RF2", "ExecCmd"), ...link("ExecCmd", "Collect") }, settings: { executionOrder: "v1" } };
}
