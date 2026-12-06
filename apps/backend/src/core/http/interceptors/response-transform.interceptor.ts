import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

const IgnoredPropertyName = Symbol('IgnoredPropertyName');

/** Skip the `{ data, statusCode }` wrapper for a route (health probes, raw webhooks). */
export function ResponseTransformInterceptorIgnore() {
  return function (
    _target: object,
    _propertyKey: string,
    descriptor: PropertyDescriptor,
  ) {
    descriptor.value[IgnoredPropertyName] = true;
  };
}

/** Wraps every success response as `{ data, statusCode }`; lists `{ items, total }` keep their total. */
@Injectable()
export class ResponseTransformInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const handler = context.getHandler() as unknown as Record<symbol, boolean>;
    if (handler[IgnoredPropertyName]) return next.handle();

    return next.handle().pipe(
      map((data) => {
        const statusCode = context.switchToHttp().getResponse().statusCode;
        if (data === undefined) return null;
        if (isPage(data)) {
          return { data: data.items, total: data.total, statusCode };
        }
        return { data, statusCode };
      }),
    );
  }
}

function isPage(data: unknown): data is { items: unknown[]; total: number } {
  return (
    typeof data === 'object' &&
    data !== null &&
    'total' in data &&
    Array.isArray((data as { items?: unknown }).items)
  );
}
