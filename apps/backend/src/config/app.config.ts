import * as dotenv from 'dotenv';
dotenv.config();

/** Dev fallbacks are fine locally; in production a missing secret must stop the boot. */
function secret(name: string, devFallback: string): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error(`${name} must be set in production`);
  }
  return devFallback;
}

/** INTEGRATION_ENCRYPTION_KEYS="id1:base64key,id2:base64key" (32-byte keys); old ids stay for decrypt. */
function integrationKeyRing(): {
  keys: Record<string, Buffer>;
  currentKeyId: string;
} {
  const raw = process.env.INTEGRATION_ENCRYPTION_KEYS;
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('INTEGRATION_ENCRYPTION_KEYS must be set in production');
    }
    return { keys: {}, currentKeyId: '' };
  }
  const keys: Record<string, Buffer> = {};
  for (const entry of raw.split(',')) {
    const [id, encoded] = entry.trim().split(':');
    const key = Buffer.from(encoded ?? '', 'base64');
    if (!id || key.length !== 32) {
      throw new Error(
        'INTEGRATION_ENCRYPTION_KEYS needs "id:base64" 32-byte keys',
      );
    }
    keys[id] = key;
  }
  const currentKeyId =
    process.env.INTEGRATION_ENCRYPTION_CURRENT_KEY_ID || Object.keys(keys)[0];
  if (!keys[currentKeyId]) {
    throw new Error(
      'INTEGRATION_ENCRYPTION_CURRENT_KEY_ID is not in the key list',
    );
  }
  return { keys, currentKeyId };
}

export const AppConfig = {
  app: {
    port: parseInt(process.env.APP_PORT ?? '3100', 10),
  },
  database: {
    host: process.env.DATABASE_HOST ?? 'localhost',
    port: parseInt(process.env.DATABASE_PORT ?? '5434', 10),
    name: process.env.DATABASE_NAME ?? 'whatsapp_bot',
    user: process.env.DATABASE_USER ?? 'whatsapp',
    password: secret('DATABASE_PASSWORD', ''),
    queryLogging: process.env.TYPEORM_QUERY_LOGGING === 'true',
  },
  // Without a host, jobs run in-process (single server, dev and tests only).
  redis: {
    host: process.env.JEST_WORKER_ID ? undefined : process.env.REDIS_HOST,
    port: parseInt(process.env.REDIS_PORT ?? '6379', 10),
    password: process.env.REDIS_PASSWORD,
    keyPrefix: process.env.REDIS_KEY_PREFIX ?? 'wabot:',
    tls: process.env.REDIS_TLS === 'true',
  },
  zenith: {
    baseUrl: process.env.ZENITH_BASE_URL ?? 'http://localhost:8000',
    apiKey: process.env.ZENITH_API_KEY ?? '',
    timeoutMs: parseInt(process.env.ZENITH_TIMEOUT_MS ?? '30000', 10),
  },
  jwt: {
    secret: secret('JWT_SECRET', 'dev-only-secret'),
    expiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
  },
  controlPlane: {
    serviceToken: secret(
      'CONTROL_PLANE_SERVICE_TOKEN',
      'dev-internal-service-token',
    ),
    contextTokenSecret: secret(
      'CONTEXT_TOKEN_SECRET',
      'dev-context-token-secret',
    ),
    contextTokenTtlSeconds: parseInt(
      process.env.CONTEXT_TOKEN_TTL_SECONDS ?? '900',
      10,
    ),
    leaseTtlSeconds: Math.min(
      3600,
      parseInt(process.env.CREDENTIAL_LEASE_TTL_SECONDS ?? '900', 10),
    ),
  },
  integration: integrationKeyRing(),
};
