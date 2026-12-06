// Generates the workflow JSONs (also written to workflows/*.json by run.mjs). No secrets inside.
const CP = "http://host.docker.internal:5703", GMAIL = "http://host.docker.internal:5704", WRITE = "http://host.docker.internal:5705";
let n = 0;
const pos = () => [260 * n++, 200];
const webhook = (path) => ({ name: "Webhook", type: "n8n-nodes-base.webhook", typeVersion: 2, position: pos(), webhookId: crypto.randomUUID(), parameters: { httpMethod: "POST", path, responseMode: "responseNode", options: {} } });
const http = (name, url, body, headers) => ({ name, type: "n8n-nodes-base.httpRequest", typeVersion: 4.2, position: pos(), parameters: {
  method: "POST", url, sendBody: true, specifyBody: "json", jsonBody: `={{ JSON.stringify(${body}) }}`,
  ...(headers && { sendHeaders: true, headerParameters: { parameters: Object.entries(headers).map(([name, value]) => ({ name, value })) } }),
  options: { response: { response: { fullResponse: true, neverError: true } } } } });
const getHttp = (name, url, headers) => ({ ...http(name, url, "{}", headers), parameters: { method: "GET", url, sendHeaders: true, headerParameters: { parameters: Object.entries(headers).map(([name, value]) => ({ name, value })) }, options: { response: { response: { fullResponse: true, neverError: true } } } } });
const isOk = (name, expr) => ({ name, type: "n8n-nodes-base.if", typeVersion: 2, position: pos(), parameters: { conditions: { options: { version: 2, caseSensitive: true, typeValidation: "loose" }, combinator: "and", conditions: [{ id: crypto.randomUUID(), leftValue: `={{ ${expr} }}`, rightValue: true, operator: { type: "boolean", operation: "true", singleValue: true } }] }, options: {} } });
const respond = (body = "$json.body", code = "$json.statusCode") => ({ name: "Respond", type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: pos(), parameters: { respondWith: "json", responseBody: `={{ ${body} }}`, options: { responseCode: `={{ ${code} }}` } } });
const wf = (name, nodes, links) => { n = 0; return { name, nodes, connections: Object.fromEntries(Object.entries(links).map(([from, outs]) => [from, { main: outs.map((o) => (o ? [{ node: o, type: "main", index: 0 }] : [])) }])), settings: { executionOrder: "v1" } }; };
const W = "$('Webhook').item.json.body";
const leaseBody = `{ contextToken: ${W}.contextToken, integrationId: ${W}.integrationId }`;

export function build(headerCredId) {
  n = 0;
  const out = {};
  // Q1 shape A: MCP Client node, endpoint + Authorization header both from this execution's lease
  out["q1-mcp-client-dynamic"] = (n = 0, wf("q1-mcp-client-dynamic", [webhook("q1-mcp-client"), http("Lease", `${CP}/internal/credentials/lease`, leaseBody),
    { name: "MCP Client", type: "@n8n/n8n-nodes-langchain.mcpClient", typeVersion: 1.1, position: pos(), onError: "continueRegularOutput", credentials: { httpHeaderAuth: { id: headerCredId, name: "per-exec-header" } },
      parameters: { serverTransport: "httpStreamable", endpointUrl: "={{ $json.body.mcpUrl }}", authentication: "headerAuth", tool: { __rl: true, mode: "id", value: "list_projects" }, inputMode: "json", jsonInput: "={{ JSON.stringify($('Webhook').item.json.body.args || {}) }}", options: {} } },
    respond("$json", "200")], { Webhook: ["Lease"], Lease: ["MCP Client"], "MCP Client": ["Respond"] }));
  // Q1: MCP Client TOOL node run standalone via Tool Executor (no LLM); same per-execution endpoint/header expressions
  out["q1-mcp-client-tool"] = (n = 0, { ...wf("q1-mcp-client-tool", [webhook("q1-mcp-tool"), http("Lease", `${CP}/internal/credentials/lease`, leaseBody),
    { name: "Tool Executor", type: "@n8n/n8n-nodes-langchain.toolExecutor", typeVersion: 1, position: pos(), onError: "continueRegularOutput", parameters: { query: "={{ JSON.stringify({ MCP_Client_Tool_list_projects: { limit: 1 } }) }}", toolName: "MCP_Client_Tool_list_projects" } },
    { name: "MCP Client Tool", type: "@n8n/n8n-nodes-langchain.mcpClientTool", typeVersion: 1.2, position: pos(), credentials: { httpHeaderAuth: { id: headerCredId, name: "per-exec-header" } },
      parameters: { endpointUrl: "={{ $('Lease').item.json.body.mcpUrl }}", serverTransport: "httpStreamable", authentication: "headerAuth", include: "all", options: {} } },
    respond("$json", "200")], { Webhook: ["Lease"], Lease: ["Tool Executor"], "Tool Executor": ["Respond"] }),
    connections: { Webhook: { main: [[{ node: "Lease", type: "main", index: 0 }]] }, Lease: { main: [[{ node: "Tool Executor", type: "main", index: 0 }]] }, "Tool Executor": { main: [[{ node: "Respond", type: "main", index: 0 }]] }, "MCP Client Tool": { ai_tool: [[{ node: "Tool Executor", type: "ai_tool", index: 0 }]] } } });
  // Q1 control: endpoint per execution but NO auth option -> shows headers cannot be set without a credential
  out["q1-mcp-client-noauth"] = (n = 0, wf("q1-mcp-client-noauth", [webhook("q1-mcp-noauth"), http("Lease", `${CP}/internal/credentials/lease`, leaseBody),
    { name: "MCP Client", type: "@n8n/n8n-nodes-langchain.mcpClient", typeVersion: 1.1, position: pos(), onError: "continueRegularOutput",
      parameters: { serverTransport: "httpStreamable", endpointUrl: "={{ $json.body.mcpUrl }}", authentication: "none", tool: { __rl: true, mode: "id", value: "list_projects" }, inputMode: "json", jsonInput: "{}", options: {} } },
    respond("$json", "200")], { Webhook: ["Lease"], Lease: ["MCP Client"], "MCP Client": ["Respond"] }));
  // Q1 shape B: single gateway URL (control plane resolves user->server, allowlist, namespace, ajv)
  out["q1-gateway"] = (n = 0, wf("q1-gateway", [webhook("q1-gateway"), http("Gateway", `${CP}/internal/mcp/call`, `{ contextToken: ${W}.contextToken, toolId: ${W}.toolId, args: ${W}.args }`), respond()], { Webhook: ["Gateway"], Gateway: ["Respond"] }));
  // Q2
  out["q2-gmail-lease"] = (n = 0, wf("q2-gmail-lease", [webhook("q2-gmail"), http("Lease", `${CP}/internal/credentials/lease`, leaseBody), isOk("Lease ok?", "$json.statusCode === 200"),
    getHttp("Gmail API", `${GMAIL}/gmail/messages`, { Authorization: "=Bearer {{ $json.body.lease }}" }), respond()],
    { Webhook: ["Lease"], Lease: ["Lease ok?"], "Lease ok?": ["Gmail API", "Respond"], "Gmail API": ["Respond"] }));
  // Q3
  const args = `${W}.args`;
  out["q3-request"] = (n = 0, wf("q3-request", [webhook("q3-request"), http("Policy", `${CP}/internal/policy/validate`, `{ contextToken: ${W}.contextToken, toolId: ${W}.toolId, args: ${args} }`),
    isOk("Needs approval?", "$json.statusCode === 200 && $json.body.requiresApproval === true"),
    http("Create approval", `${CP}/approvals`, `{ contextToken: ${W}.contextToken, toolId: ${W}.toolId, args: ${args} }`), respond()],
    { Webhook: ["Policy"], Policy: ["Needs approval?"], "Needs approval?": ["Create approval", "Respond"], "Create approval": ["Respond"] }));
  out["q3-confirm"] = (n = 0, wf("q3-confirm", [webhook("q3-confirm"), http("Consume approval", `${CP}/approvals/consume`, `{ contextToken: ${W}.contextToken, approvalId: ${W}.approvalId, toolId: "send_reply", args: ${args} }`),
    isOk("Consumed?", "$json.statusCode === 200"), http("Write API", `${WRITE}/send`, `${args}`, { "X-Exec-Token": "={{ $json.body.executionToken }}" }), respond()],
    { Webhook: ["Consume approval"], "Consume approval": ["Consumed?"], "Consumed?": ["Write API", "Respond"], "Write API": ["Respond"] }));
  // Tampered workflow: approval step removed, calls the write API directly (optionally with a forged/replayed token)
  out["q3-bypass-no-approval"] = (n = 0, wf("q3-bypass-no-approval", [webhook("q3-bypass"), http("Write API", `${WRITE}/send`, args, { "X-Exec-Token": `={{ ${W}.execToken || '' }}` }), respond()], { Webhook: ["Write API"], "Write API": ["Respond"] }));
  return out;
}
