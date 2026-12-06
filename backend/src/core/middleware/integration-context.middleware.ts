import {
  ForbiddenException,
  Inject,
  Injectable,
  NestMiddleware,
  Optional,
} from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import {
  INTEGRATION_OWNERSHIP,
  IntegrationOwnership,
} from '../context/integration-ownership';
import { UserContext } from '../context/user-context';

export const INTEGRATION_HEADER = 'x-integration-id';

/** Binds the optional x-integration-id header to the context once the caller owns it. */
@Injectable()
export class IntegrationContextMiddleware implements NestMiddleware {
  constructor(
    private readonly userContext: UserContext,
    @Optional()
    @Inject(INTEGRATION_OWNERSHIP)
    private readonly ownership?: IntegrationOwnership,
  ) {}

  async use(req: Request, _res: Response, next: NextFunction) {
    const header = req.headers[INTEGRATION_HEADER];
    const userId = this.userContext.getUserId();
    if (typeof header !== 'string' || !header || !userId) return next();

    // Fail closed: no registry bound or foreign id looks the same to the caller.
    const isOwned = await this.ownership?.isOwnedBy(header, userId);
    if (!isOwned) throw new ForbiddenException('Unknown integration');
    this.userContext.setIntegrationId(header);
    next();
  }
}
