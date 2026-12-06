import { Injectable, NestMiddleware } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NextFunction, Request, Response } from 'express';

/**
 * Populates req.user from a valid Bearer JWT so later middleware can read it.
 * It never rejects: GlobalAuthGuard stays the single enforcement point (it
 * respects @Public), so an invalid token simply leaves req.user unset here.
 */
@Injectable()
export class AuthMiddleware implements NestMiddleware {
  constructor(private readonly jwt: JwtService) {}

  async use(req: Request, _res: Response, next: NextFunction) {
    const [scheme, token] = String(req.headers.authorization ?? '').split(' ');
    if (scheme === 'Bearer' && token) {
      try {
        (req as Request & { user?: unknown }).user =
          await this.jwt.verifyAsync(token);
      } catch {
        // left unauthenticated; the guard returns 401 for non-public routes
      }
    }
    next();
  }
}
