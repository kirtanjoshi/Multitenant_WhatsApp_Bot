export const INTEGRATION_OWNERSHIP = Symbol('INTEGRATION_OWNERSHIP');

/** Implemented by the integration registry (later task); bind it to INTEGRATION_OWNERSHIP. */
export interface IntegrationOwnership {
  isOwnedBy(integrationId: string, userId: string): Promise<boolean>;
}
