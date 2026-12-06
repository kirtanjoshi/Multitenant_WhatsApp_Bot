export enum IntegrationType {
  Mcp = 'mcp',
  Api = 'api',
  Workflow = 'workflow',
  ClaudeBridge = 'claude-bridge',
}

export const REVOCATION_LISTENER = Symbol('REVOCATION_LISTENER');

/**
 * Bind one or more implementations to REVOCATION_LISTENER (as an array provider);
 * the approval engine uses it to invalidate pending approvals.
 */
export interface RevocationListener {
  onIntegrationRevoked(integrationId: string, userId: string): Promise<void>;
}

export type CredentialPayload = Record<string, unknown>;
