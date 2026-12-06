import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { Request } from 'express';
import { AppConfig } from '../../config/app.config';

/**
 * Authenticates n8n (and only n8n) calling /internal/* routes using a shared
 * service bearer token compared in constant time.
 */
@Injectable()
export class InternalServiceGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.headers.authorization ?? '';
    const expected = `Bearer ${AppConfig.controlPlane.serviceToken}`;
    const givenBuf = Buffer.from(auth, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (
      givenBuf.length !== expectedBuf.length ||
      !timingSafeEqual(givenBuf, expectedBuf)
    ) {
      throw new UnauthorizedException('Invalid internal service credentials');
    }
    return true;
  }
}
