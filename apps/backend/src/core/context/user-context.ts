import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'async_hooks';

export interface RequestContext {
  userId: string;
  /** Set by IntegrationContextMiddleware once ownership is verified. */
  integrationId?: string;
}

/** Request-scoped caller identity (AsyncLocalStorage), never taken from the body. */
@Injectable()
export class UserContext {
  private static readonly storage = new AsyncLocalStorage<RequestContext>();

  run(context: RequestContext, next: () => void): void {
    UserContext.storage.run(context, next);
  }

  getUserId(): string | undefined {
    return UserContext.storage.getStore()?.userId;
  }

  getIntegrationId(): string | undefined {
    return UserContext.storage.getStore()?.integrationId;
  }

  setIntegrationId(integrationId: string): void {
    const store = UserContext.storage.getStore();
    if (store) store.integrationId = integrationId;
  }
}
