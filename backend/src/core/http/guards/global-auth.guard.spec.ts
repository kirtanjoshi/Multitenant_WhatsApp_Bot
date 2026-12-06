import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { GlobalAuthGuard } from './global-auth.guard';

const jwt = new JwtService({ secret: 'test' });
const guard = new GlobalAuthGuard(new Reflector(), jwt);

function ctx(authorization?: string, isPublic = false): ExecutionContext {
  const handler = () => undefined;
  if (isPublic) Reflect.defineMetadata('isPublic', true, handler);
  return {
    getType: () => 'http',
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => ({ headers: { authorization } }),
    }),
  } as unknown as ExecutionContext;
}

describe('GlobalAuthGuard', () => {
  it('lets @Public routes through', async () => {
    await expect(guard.canActivate(ctx(undefined, true))).resolves.toBe(true);
  });
  it('rejects a missing or invalid token', async () => {
    await expect(guard.canActivate(ctx())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(guard.canActivate(ctx('Bearer nope'))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
  it('accepts a valid token', async () => {
    const token = await jwt.signAsync({ sub: 1 });
    await expect(guard.canActivate(ctx(`Bearer ${token}`))).resolves.toBe(true);
  });
});
