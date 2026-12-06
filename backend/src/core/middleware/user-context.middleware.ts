import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { UserContext } from '../context/user-context';

/** Opens the request-scoped context for the JWT subject (platform user id). */
@Injectable()
export class UserContextMiddleware implements NestMiddleware {
  constructor(private readonly userContext: UserContext) {}

  use(req: Request, _res: Response, next: NextFunction) {
    const subject = (req as Request & { user?: { sub?: unknown } }).user?.sub;
    if (typeof subject === 'string' && subject) {
      this.userContext.run({ userId: subject }, next);
    } else {
      next();
    }
  }
}
