import {
  BadGatewayException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../automation/audit/audit.service';
import { IntegrationService } from '../integration/integration.service';
import { ApprovalService } from './approval.service';
import { PolicyService, ToolSchema } from './policy.service';

export interface DiscoveredMcpTool {
  namespacedId: string;
  rawName: string;
  description: string;
  riskTier: 'read' | 'write';
  inputSchema?: ToolSchema;
}

export interface McpCallInput {
  userId: string;
  correlationId: string;
  integrationId: string;
  namespacedTool: string;
  args: Record<string, unknown>;
  executionToken?: string;
  allowLoopback?: boolean;
}

const sanitizeDescription = (raw: unknown): string =>
  String(raw ?? '')
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);

/**
 * Control-plane MCP Gateway — Shape B (PRD v0.5 Section 04, WHATSAPP-19).
 * Resolves the caller's own integration, enforces SSRF/allowlist/schema/approval
 * rules outside n8n, and invokes the remote Streamable HTTP MCP server.
 */
@Injectable()
export class McpGatewayService {
  private readonly discoveryCache = new Map<
    string,
    { expiresAt: number; tools: DiscoveredMcpTool[] }
  >();

  constructor(
    private readonly integrations: IntegrationService,
    private readonly policy: PolicyService,
    private readonly approvals: ApprovalService,
    private readonly audit: AuditService,
  ) {}

  /** Generic allowlisted tool catalog for all active MCP integrations of a user. */
  async getAllowedCatalog(userId: string): Promise<
    Array<{
      integrationId: string;
      serverName: string;
      tools: DiscoveredMcpTool[];
    }>
  > {
    const servers = await this.integrations.listActiveMcpForUser(userId);
    const catalog: Array<{
      integrationId: string;
      serverName: string;
      tools: DiscoveredMcpTool[];
    }> = [];
    for (const server of servers) {
      const allowed = new Set(server.allowedTools ?? []);
      if (allowed.size === 0) {
        catalog.push({
          integrationId: server.id,
          serverName: server.friendlyName,
          tools: [],
        });
        continue;
      }
      const cached = this.discoveryCache.get(server.id);
      let tools: DiscoveredMcpTool[];
      if (cached && cached.expiresAt > Date.now()) {
        tools = cached.tools;
      } else {
        try {
          tools = await this.discoverTools(userId, server.id);
          this.discoveryCache.set(server.id, {
            expiresAt: Date.now() + 5 * 60_000,
            tools,
          });
        } catch {
          tools = [];
        }
      }
      catalog.push({
        integrationId: server.id,
        serverName: server.friendlyName,
        tools: tools.filter((t) => allowed.has(t.namespacedId)),
      });
    }
    return catalog;
  }

  async discoverTools(
    userId: string,
    integrationId: string,
    allowLoopback = false,
  ): Promise<DiscoveredMcpTool[]> {
    const { endpoint, bearerToken } = await this.resolveMcpConnection(
      userId,
      integrationId,
      allowLoopback,
    );
    const result = (await this.rpc(endpoint, bearerToken, 'tools/list', {})) as {
      tools?: Array<{
        name: string;
        description?: string;
        inputSchema?: ToolSchema;
      }>;
    };
    return (result.tools ?? []).map((t) => ({
      namespacedId: `${integrationId}.${t.name}`,
      rawName: t.name,
      description: sanitizeDescription(t.description),
      riskTier: this.policy.classifyRisk(t.name),
      inputSchema: t.inputSchema,
    }));
  }

  async invokeTool(input: McpCallInput): Promise<unknown> {
    const owned = await this.integrations.isOwnedBy(
      input.integrationId,
      input.userId,
    );
    if (!owned) throw new NotFoundException('Integration not found');

    const { endpoint, bearerToken, allowedTools } =
      await this.resolveMcpConnection(
        input.userId,
        input.integrationId,
        input.allowLoopback ?? false,
      );

    const rawName = input.namespacedTool.startsWith(`${input.integrationId}.`)
      ? input.namespacedTool.slice(input.integrationId.length + 1)
      : input.namespacedTool;
    const riskTier = this.policy.classifyRisk(rawName);
    const hasValidApproval =
      riskTier === 'write' && input.executionToken
        ? this.approvals.verifyExecutionToken(
            input.executionToken,
            input.userId,
            input.integrationId,
            input.namespacedTool,
            input.args,
          )
        : false;

    const checked = this.policy.validateToolCall({
      integrationId: input.integrationId,
      allowedTools,
      namespacedTool: input.namespacedTool,
      args: input.args,
      riskTier,
      hasValidApproval,
    });

    const result = await this.rpc(endpoint, bearerToken, 'tools/call', {
      name: checked.rawToolName,
      arguments: input.args ?? {},
    });

    await this.audit.record({
      userId: input.userId,
      actor: 'mcp_gateway',
      action: `mcp.call:${checked.rawToolName}`,
      target: `integration:${input.integrationId}`,
      decision: 'allow',
      outcome: 'success',
      correlationId: input.correlationId,
      metadata: { riskTier: checked.riskTier },
    });

    return result;
  }

  private async resolveMcpConnection(
    userId: string,
    integrationId: string,
    allowLoopback: boolean,
  ): Promise<{ endpoint: string; bearerToken: string; allowedTools: string[] }> {
    const integration = await this.integrations.findActiveForUser(
      integrationId,
      userId,
    );
    if (!integration) throw new NotFoundException('Integration not found');
    const creds = await this.integrations.getCredentials(integrationId);
    const endpoint =
      typeof creds.endpoint === 'string'
        ? creds.endpoint
        : typeof creds.url === 'string'
          ? creds.url
          : '';
    if (!endpoint) {
      throw new ForbiddenException('MCP integration is missing endpoint URL');
    }
    this.policy.assertSafeEndpoint(endpoint, allowLoopback);
    const bearerToken =
      (typeof creds.bearerToken === 'string' && creds.bearerToken) ||
      (typeof creds.token === 'string' && creds.token) ||
      (typeof creds.accessToken === 'string' && creds.accessToken) ||
      '';
    return {
      endpoint,
      bearerToken,
      allowedTools: integration.allowedTools ?? [],
    };
  }

  private async rpc(
    endpoint: string,
    bearerToken: string,
    method: string,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method,
        params,
      }),
    });
    if (!res.ok) {
      throw new BadGatewayException(`MCP upstream HTTP ${res.status}`);
    }
    const text = await res.text();
    const jsonLine = text.startsWith('event:')
      ? text
          .split(/\r?\n/)
          .find((l) => l.startsWith('data:'))
          ?.slice(5)
          .trim() ?? '{}'
      : text;
    const parsed = JSON.parse(jsonLine) as {
      result?: unknown;
      error?: { message?: string };
    };
    if (parsed.error) {
      throw new BadGatewayException(
        parsed.error.message ?? 'MCP upstream RPC error',
      );
    }
    return parsed.result ?? {};
  }
}
