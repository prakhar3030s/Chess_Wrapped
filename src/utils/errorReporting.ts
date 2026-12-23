export interface ClientErrorReportOptions {
  dsn?: string;
  fetchFn?: typeof fetch;
}

interface NormalizedClientError {
  name: string;
  message: string;
  stack?: string;
}

interface ParsedSentryDsn {
  endpoint: string;
  publicKey: string;
  dsn: string;
}

const SENSITIVE_CONTEXT_KEY =
  /(?:token|secret|password|passwd|authorization|cookie|credential|dsn|(?:api|access|secret|auth|private|sentry)[_-]?key)/i;

function redactClientString(value: string): string {
  return value
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/@\s]+)@/g, '$1[REDACTED]@')
    .replace(
      /([?&](?:token|secret|password|passwd|api_?key|sentry_key|auth|access_token)=)[^&\s]+/gi,
      '$1[REDACTED]',
    );
}

function normalizeClientError(error: unknown): NormalizedClientError {
  if (error instanceof Error) {
    return {
      name: error.name || 'Error',
      message: redactClientString(error.message || 'Unknown error'),
      ...(typeof error.stack === 'string' ? { stack: redactClientString(error.stack) } : {}),
    };
  }
  if (typeof error === 'string') {
    return {
      name: 'Error',
      message: redactClientString(error),
    };
  }
  try {
    return {
      name: 'Error',
      message: redactClientString(JSON.stringify(error) ?? String(error)),
    };
  } catch {
    return {
      name: 'Error',
      message: redactClientString(String(error)),
    };
  }
}

function sanitizeContext(
  context: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!context) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(context)) {
    if (v === undefined) continue;
    if (SENSITIVE_CONTEXT_KEY.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = redactClientString(v);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    } else {
      try {
        out[k] = JSON.parse(redactClientString(JSON.stringify(v)));
      } catch {
        out[k] = redactClientString(String(v));
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function readConfiguredSentryDsn(explicitDsn?: string): string | undefined {
  if (typeof explicitDsn === 'string') {
    const trimmed = explicitDsn.trim();
    return trimmed || undefined;
  }
  try {
    const env = (import.meta as unknown as { env?: Record<string, unknown> }).env;
    if (typeof env?.VITE_SENTRY_DSN === 'string' && env.VITE_SENTRY_DSN.trim()) {
      return env.VITE_SENTRY_DSN.trim();
    }
  } catch {
    // Ignore restricted import.meta access
  }
  try {
    if (typeof process !== 'undefined' && process.env) {
      const val = process.env.VITE_SENTRY_DSN;
      if (typeof val === 'string' && val.trim()) {
        return val.trim();
      }
    }
  } catch {
    // Ignore restricted process access
  }
  return undefined;
}

export function parseSentryDsn(rawDsn: string | undefined): ParsedSentryDsn | null {
  if (!rawDsn) return null;
  const trimmed = rawDsn.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' || !parsed.username || !parsed.host) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) {
    return null;
  }
  const projectId = segments[segments.length - 1];
  if (!/^\d+$/.test(projectId)) {
    return null;
  }

  const baseSegments = segments.slice(0, -1);
  const basePath = baseSegments.length > 0 ? `/${baseSegments.join('/')}` : '';
  const endpoint = `https://${parsed.host}${basePath}/api/${projectId}/envelope/`;

  return {
    endpoint,
    publicKey: parsed.username,
    dsn: trimmed,
  };
}

function createEventId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return globalThis.crypto.randomUUID().replace(/-/g, '');
    }
  } catch {
    // Fallback below
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`
    .padEnd(32, '0')
    .slice(0, 32);
}

export function reportClientError(
  error: unknown,
  context?: Record<string, unknown>,
  options?: ClientErrorReportOptions,
): void {
  const normalizedError = normalizeClientError(error);
  const sanitizedContext = sanitizeContext(context);
  const path =
    typeof window !== 'undefined' && window.location ? window.location.pathname : undefined;

  const payload = {
    ts: new Date().toISOString(),
    source: 'chess-wrapped-client',
    error: normalizedError,
    ...(sanitizedContext ? { context: sanitizedContext } : {}),
    ...(path ? { path } : {}),
  };

  console.error(JSON.stringify(payload));

  const parsedDsn = parseSentryDsn(readConfiguredSentryDsn(options?.dsn));
  if (!parsedDsn) {
    return;
  }

  const fetchFn =
    options?.fetchFn ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch : undefined);
  if (!fetchFn) {
    return;
  }

  try {
    const eventId = createEventId();
    const sentAt = payload.ts;
    const envelopeHeader = JSON.stringify({
      event_id: eventId,
      sent_at: sentAt,
      dsn: parsedDsn.dsn,
    });
    const itemHeader = JSON.stringify({ type: 'event' });
    const eventBody = JSON.stringify({
      event_id: eventId,
      timestamp: sentAt,
      platform: 'javascript',
      level: 'error',
      exception: {
        values: [
          {
            type: normalizedError.name,
            value: normalizedError.message,
          },
        ],
      },
      extra: {
        ...(sanitizedContext ?? {}),
        ...(path ? { path } : {}),
      },
    });

    void Promise.resolve(
      fetchFn(parsedDsn.endpoint, {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/x-sentry-envelope',
          'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=chess-wrapped/1.0.0, sentry_key=${parsedDsn.publicKey}`,
        },
        body: `${envelopeHeader}\n${itemHeader}\n${eventBody}`,
      }),
    ).catch(() => {});
  } catch {
    // Non-blocking error reporting must never throw
  }
}
