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
};
