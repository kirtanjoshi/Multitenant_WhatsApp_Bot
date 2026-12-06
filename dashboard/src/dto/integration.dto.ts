export type IntegrationType = 'mcp' | 'gmail' | 'claude_bridge';

export interface IntegrationDto {
  id: string;
  type: IntegrationType;
  friendlyName: string;
  enabled: boolean;
  allowedTools: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateIntegrationPayload {
  type: IntegrationType;
  friendlyName: string;
  credentials: Record<string, unknown>;
}

export interface UpdateIntegrationPayload {
  friendlyName?: string;
  enabled?: boolean;
  allowedTools?: string[];
}

export interface DiscoveredToolDto {
  namespacedId: string;
  rawName: string;
  description: string;
  riskTier: 'read' | 'write';
}
