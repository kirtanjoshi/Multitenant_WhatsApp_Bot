import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';

export type RiskTier = 'read' | 'write';

export interface ToolSchema {
  type?: string;
  required?: string[];
  properties?: Record<string, { type?: string }>;
  additionalProperties?: boolean;
}

export interface PolicyCheckInput {
  integrationId: string;
  allowedTools: string[];
  namespacedTool: string;
  args: Record<string, unknown>;
  schema?: ToolSchema;
  riskTier: RiskTier;
  hasValidApproval?: boolean;
}

const PRIVATE_IPV4 =
  /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/;
const BLOCKED_HOSTS = new Set([
  'localhost',
  '0.0.0.0',
  '::1',
  '[::1]',
  'metadata.google.internal',
]);
const WRITE_VERB =
  /(^|[._-])(create|update|delete|remove|send|post|put|patch|write|assign|close|start|complete|cancel|revoke|modify|set|add|record|save|run)/i;

/**
 * Control-plane policy gate (WHATSAPP-20 / MCP-03):
 * - Blocks SSRF / private / non-HTTP(S) endpoints
 * - Enforces <integrationId>.<tool> namespacing and explicit tool allowlists
 * - Validates arguments against tool JSON schema
 * - Classifies read vs write risk tier and blocks unapproved writes
 */
@Injectable()
export class PolicyService {
  assertSafeEndpoint(rawUrl: string, allowLoopback = false): URL {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new BadRequestException('Invalid MCP endpoint URL');
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new ForbiddenException('Unsupported MCP transport protocol');
    }
    if (
      process.env.NODE_ENV === 'production' &&
      parsed.protocol !== 'https:'
    ) {
      throw new ForbiddenException('HTTPS is required in production');
    }
    const host = parsed.hostname.toLowerCase();
    if (!allowLoopback) {
      if (
        BLOCKED_HOSTS.has(host) ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        PRIVATE_IPV4.test(host) ||
        host.startsWith('fc') ||
        host.startsWith('fd') ||
        host.startsWith('fe80:')
      ) {
        throw new ForbiddenException('Blocked private or loopback endpoint');
      }
    }
    return parsed;
  }

  classifyRisk(toolName: string): RiskTier {
    return WRITE_VERB.test(toolName) ? 'write' : 'read';
  }

  validateToolCall(input: PolicyCheckInput): {
    allowed: true;
    rawToolName: string;
    riskTier: RiskTier;
  } {
    const prefix = `${input.integrationId}.`;
    if (
      !input.namespacedTool.startsWith(prefix) ||
      input.namespacedTool.length <= prefix.length
    ) {
      throw new BadRequestException(
        `Tool must be namespaced as ${input.integrationId}.<tool>`,
      );
    }
    if (!input.allowedTools.includes(input.namespacedTool)) {
      throw new ForbiddenException(
        `Tool ${input.namespacedTool} is not in the integration allowlist`,
      );
    }
    if (input.schema) {
      this.validateArgs(input.args ?? {}, input.schema);
    }
    if (input.riskTier === 'write' && !input.hasValidApproval) {
      throw new ForbiddenException(
        'Write action requires a valid single-use approval',
      );
    }
    return {
      allowed: true,
      rawToolName: input.namespacedTool.slice(prefix.length),
      riskTier: input.riskTier,
    };
  }

  private validateArgs(args: Record<string, unknown>, schema: ToolSchema): void {
    if (typeof args !== 'object' || args === null || Array.isArray(args)) {
      throw new BadRequestException('Tool arguments must be a JSON object');
    }
    for (const req of schema.required ?? []) {
      if (args[req] === undefined || args[req] === null) {
        throw new BadRequestException(`Missing required argument: ${req}`);
      }
    }
    if (schema.additionalProperties === false && schema.properties) {
      const allowed = new Set(Object.keys(schema.properties));
      for (const key of Object.keys(args)) {
        if (!allowed.has(key)) {
          throw new BadRequestException(`Unexpected argument: ${key}`);
        }
      }
    }
    for (const [key, prop] of Object.entries(schema.properties ?? {})) {
      const val = args[key];
      if (val === undefined || val === null || !prop.type) continue;
      const ok =
        (prop.type === 'string' && typeof val === 'string') ||
        (prop.type === 'number' && typeof val === 'number') ||
        (prop.type === 'integer' && Number.isInteger(val)) ||
        (prop.type === 'boolean' && typeof val === 'boolean') ||
        (prop.type === 'array' && Array.isArray(val)) ||
        (prop.type === 'object' && typeof val === 'object' && !Array.isArray(val));
      if (!ok) {
        throw new BadRequestException(
          `Argument ${key} must be of type ${prop.type}`,
        );
      }
    }
  }
}
