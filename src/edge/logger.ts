export type LogLevel = 'warn' | 'error' | 'info';

export interface ApiLogEvent {
  ts: string;
  level: LogLevel;
  route: string;
  event: string;
  requestId?: string;
  status?: number;
  durationMs?: number;
  cacheStatus?: string;
  key?: string;
  error?: string;
  meta?: Record<string, unknown>;
}

const SENSITIVE_KEY_PATTERN =
  /(?:token|secret|password|passwd|authorization|cookie|credential|dsn|(?:api|access|secret|auth|private|sentry)[_-]?key)/i;

const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const URL_CREDENTIALS_PATTERN = /([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/@\s]+)@/g;
const QUERY_SECRET_PATTERN =
  /([?&](?:token|secret|password|passwd|api_?key|sentry_key|auth|access_token)=)[^&\s]+/gi;

export function redactLogString(value: string): string {
  return value
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(URL_CREDENTIALS_PATTERN, '$1[REDACTED]@')
    .replace(QUERY_SECRET_PATTERN, '$1[REDACTED]');
}

function sanitizeLogValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return redactLogString(value);
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactLogString(value.message),
    };
  }
  if (typeof value !== 'object') {
    return String(value);
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= 5) {
    return '[MaxDepth]';
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeLogValue(item, seen, depth + 1));
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeLogValue(v, seen, depth + 1);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function createRequestId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
  } catch {
    // Fall back to timestamp + random suffix
  }
  return `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function logApiEvent(event: Omit<ApiLogEvent, 'ts'>): void {
  const seen = new WeakSet<object>();
  const payload: ApiLogEvent = {
    ts: new Date().toISOString(),
    level: event.level,
    route: redactLogString(event.route),
    event: redactLogString(event.event),
    ...(event.requestId !== undefined ? { requestId: redactLogString(event.requestId) } : {}),
    ...(event.status !== undefined ? { status: event.status } : {}),
    ...(event.durationMs !== undefined
      ? { durationMs: Math.max(0, Math.round(event.durationMs)) }
      : {}),
    ...(event.cacheStatus !== undefined ? { cacheStatus: redactLogString(event.cacheStatus) } : {}),
    ...(event.key !== undefined ? { key: redactLogString(event.key) } : {}),
    ...(event.error !== undefined ? { error: redactLogString(event.error) } : {}),
    ...(event.meta !== undefined
      ? { meta: sanitizeLogValue(event.meta, seen, 0) as Record<string, unknown> }
      : {}),
  };

  const line = JSON.stringify(payload);
  if (payload.level === 'error') {
    console.error(line);
  } else {
    console.warn(line);
  }
}
