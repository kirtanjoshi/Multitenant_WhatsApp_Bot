import assert from "node:assert";
import { McpIntegration } from "./discover.ts";
import { startMock } from "./mock-server.ts";

const a = await startMock("alpha", "tokA"), b = await startMock("beta", "tokB");
const ia = await new McpIntegration("alpha", a.url, "tokA").connect();
const ib = await new McpIntegration("beta", b.url, "tokB").connect();
console.log("discovered:", [...ia.tools, ...ib.tools].map((t) => `${t.id} ro=${t.readOnly} schema=${JSON.stringify(t.inputSchema)}`));
const ids = [...ia.tools, ...ib.tools].map((t) => t.id);
assert.deepEqual(ids, ["alpha.list_projects", "beta.list_projects"]); // same name, no collision

const ra = await ia.call("alpha.list_projects", { limit: 1 }), rb = await ib.call("beta.list_projects", {});
console.log("alpha call:", JSON.stringify(ra.content)); console.log("beta call:", JSON.stringify(rb.content));
assert.match(JSON.stringify(ra.content), /alpha-p1/); assert.match(JSON.stringify(rb.content), /beta-p1/);

await assert.rejects(ia.call("alpha.list_projects", { limit: 999 }), /INVALID_ARGS/);   // ajv blocks before network
await assert.rejects(ia.call("beta.list_projects", {}), /UNKNOWN_TOOL/);                // foreign id not routable
await assert.rejects(new McpIntegration("bad", "x", "t").connect(), /Invalid URL/);
await assert.rejects(new McpIntegration("s", "stdio://foo", "t").connect(), /UNSUPPORTED_TRANSPORT/);
await assert.rejects(new McpIntegration("w", a.url, "wrong").connect(), (e: Error) => { console.log("bad token error:", e.message.slice(0, 80)); return true; });
console.log("ALL OK");
await ia.close(); await ib.close(); a.server.close(); b.server.close();
