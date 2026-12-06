/** Read from env when first accessed so tests and production boots see the real environment. */
function hmacKey(): string {
  const value = process.env.WAHA_WEBHOOK_HMAC_KEY;
  if (value) return value;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('WAHA_WEBHOOK_HMAC_KEY must be set in production');
  }
  return '';
}

export const MessagingConfig = {
  get baseUrl(): string {
    return process.env.WAHA_BASE_URL ?? 'http://localhost:3000';
  },
  get apiKey(): string {
    return process.env.WAHA_API_KEY ?? '';
  },
  get session(): string {
    return process.env.WAHA_SESSION ?? 'default';
  },
  get webhookHmacKey(): string {
    return hmacKey();
  },
  maxEventAgeMs: 5 * 60 * 1000,
  dedupTtlSeconds: 10 * 60,
};
