const SENSITIVE_KEY =
  /token|secret|password|passwd|authorization|api[-_]?key|cookie|credential|text|body|message|content|prompt/i;
const MAX_STRING = 200;
const MAX_DEPTH = 4;
const MAX_ARRAY = 20;

export const REDACTED = '[redacted]';

/** Returns a copy that is safe to store: secrets and message text dropped, long strings cut. */
export function redact(value: unknown, depth = 0): unknown {
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? '[truncated]' : value;
  }
  if (depth >= MAX_DEPTH) return '[truncated]';
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY).map((item) => redact(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1);
    }
    return out;
  }
  return undefined; // functions, symbols, undefined
}

export function redactRecord(
  value: Record<string, unknown> | undefined,
): Record<string, unknown> {
  return value ? (redact(value) as Record<string, unknown>) : {};
}
