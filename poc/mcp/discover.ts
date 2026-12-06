import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import Ajv from "ajv";

const ajv = new Ajv({ strict: false });
const ALLOWED_TRANSPORTS = ["http:", "https:"]; // Streamable HTTP only; stdio/sse rejected explicitly

export interface RegisteredTool { id: string; name: string; description: string; inputSchema: object; readOnly: boolean }

export class McpIntegration {
  tools: RegisteredTool[] = [];
  private client = new Client({ name: "whatsapp-bot-poc", version: "0.0.1" });
  constructor(readonly integrationId: string, private url: string, private token: string) {}

  async connect() {
    const u = new URL(this.url);
    if (!ALLOWED_TRANSPORTS.includes(u.protocol)) throw new Error(`UNSUPPORTED_TRANSPORT: ${u.protocol} (integration ${this.integrationId})`);
    await this.client.connect(new StreamableHTTPClientTransport(u, { requestInit: { headers: { Authorization: `Bearer ${this.token}` } } }));
    const { tools } = await this.client.listTools();
    this.tools = tools.map((t) => ({
      id: `${this.integrationId}.${t.name}`, name: t.name,
      // untrusted: stripped of control chars, truncated, never fed as instructions
      description: (t.description ?? "").replace(/[\u0000-\u001f]/g, " ").slice(0, 300),
      inputSchema: t.inputSchema, readOnly: t.annotations?.readOnlyHint === true,
    }));
    return this;
  }

  async call(id: string, args: Record<string, unknown>) {
    const tool = this.tools.find((t) => t.id === id);
    if (!tool) throw new Error(`UNKNOWN_TOOL: ${id}`);
    const validate = ajv.compile(tool.inputSchema);
    if (!validate(args)) throw new Error(`INVALID_ARGS: ${ajv.errorsText(validate.errors)}`);
    return this.client.callTool({ name: tool.name, arguments: args });
  }
  close() { return this.client.close(); }
}

// CLI: MCP_URL, MCP_TOKEN, MCP_CALL (tool name, optional), MCP_ARGS (json, optional)
if (process.argv[1]?.endsWith("discover.ts")) {
  const { MCP_URL, MCP_TOKEN, MCP_CALL, MCP_ARGS } = process.env;
  if (!MCP_URL || !MCP_TOKEN) { console.error("Set MCP_URL and MCP_TOKEN"); process.exit(1); }
  const it = await new McpIntegration("nextforge", MCP_URL, MCP_TOKEN).connect();
  for (const t of it.tools) console.log(t.id, t.readOnly ? "[ro]" : "[rw]", JSON.stringify(t.inputSchema));
  if (MCP_CALL) console.log(JSON.stringify(await it.call(`nextforge.${MCP_CALL}`, JSON.parse(MCP_ARGS ?? "{}"))));
  await it.close();
}
