import Redis from 'ioredis';
import { AppConfig } from '../../config/app.config';
import { DedupStore } from './messaging.types';

/** Single-process fallback (dev/tests); lost on restart. Use Redis for more than one server. */
export class InMemoryDedupStore implements DedupStore {
  private readonly seen = new Map<string, number>();

  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    const now = Date.now();
    for (const [k, expiresAt] of this.seen) {
      if (expiresAt <= now) this.seen.delete(k);
    }
    if (this.seen.has(key)) return false;
    this.seen.set(key, now + ttlSeconds * 1000);
    return true;
  }
}

/** SET key NX EX: atomic across servers and restarts. */
export class RedisDedupStore implements DedupStore {
  constructor(private readonly redis: Redis) {}

  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    return (await this.redis.set(key, '1', 'EX', ttlSeconds, 'NX')) === 'OK';
  }
}

export function createDedupStore(): DedupStore {
  const { host, port, password, tls, keyPrefix } = AppConfig.redis;
  if (!host) return new InMemoryDedupStore();
  return new RedisDedupStore(
    new Redis({
      host,
      port,
      password,
      tls: tls ? {} : undefined,
      keyPrefix: `${keyPrefix}dedup:`,
    }),
  );
}
