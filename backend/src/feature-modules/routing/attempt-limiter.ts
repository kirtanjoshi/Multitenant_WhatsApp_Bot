import Redis from 'ioredis';
import { AppConfig } from '../../config/app.config';

export const ATTEMPT_LIMITER = Symbol('ATTEMPT_LIMITER');

/** Fixed-window counter: the window starts at the first hit of a key. */
export interface AttemptLimiter {
  count(key: string): Promise<number>;
  hit(key: string, windowSeconds: number): Promise<number>;
}

/** Single-process fallback (dev/tests); lost on restart. Use Redis for more than one server. */
export class InMemoryAttemptLimiter implements AttemptLimiter {
  private readonly windows = new Map<string, { n: number; resetAt: number }>();

  async count(key: string): Promise<number> {
    const entry = this.windows.get(key);
    if (!entry || entry.resetAt <= Date.now()) return 0;
    return entry.n;
  }

  async hit(key: string, windowSeconds: number): Promise<number> {
    const now = Date.now();
    for (const [k, entry] of this.windows) {
      if (entry.resetAt <= now) this.windows.delete(k);
    }
    const entry = this.windows.get(key) ?? {
      n: 0,
      resetAt: now + windowSeconds * 1000,
    };
    entry.n += 1;
    this.windows.set(key, entry);
    return entry.n;
  }
}

/** INCR + EXPIRE on first hit: shared across servers and restarts. */
export class RedisAttemptLimiter implements AttemptLimiter {
  constructor(private readonly redis: Redis) {}

  async count(key: string): Promise<number> {
    return Number(await this.redis.get(key)) || 0;
  }

  async hit(key: string, windowSeconds: number): Promise<number> {
    const n = await this.redis.incr(key);
    if (n === 1) await this.redis.expire(key, windowSeconds);
    return n;
  }
}

export function createAttemptLimiter(): AttemptLimiter {
  const { host, port, password, tls, keyPrefix } = AppConfig.redis;
  if (!host) return new InMemoryAttemptLimiter();
  return new RedisAttemptLimiter(
    new Redis({
      host,
      port,
      password,
      tls: tls ? {} : undefined,
      keyPrefix: `${keyPrefix}ratelimit:`,
    }),
  );
}
