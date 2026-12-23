import { ALLOWED_AVATAR_HOSTS } from '../config/constants.js';
import { CHESS_WRAPPED_USER_AGENT, SITE_URL } from '../config/site.js';
import { createRequestId, logApiEvent } from './logger.js';
import { checkRateLimit, rateLimitResponse } from './rateLimit.js';

export { ALLOWED_AVATAR_HOSTS };

export const ALLOWED_AVATAR_MIME: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const MAX_AVATAR_REDIRECTS = 2;
const AVATAR_FETCH_TIMEOUT_MS = 5000;
const AVATAR_ACCEPT_HEADER = 'image/png,image/jpeg,image/webp,image/gif,image/avif,*/*;q=0.1';

export interface AvatarProxyDeps {
  fetchFn?: typeof fetch;
  rateLimit?: boolean;
  upstashUrl?: string;
  upstashToken?: string;
  nowFn?: () => number;
  siteUrl?: string;
  allowedCorsOrigins?: string | readonly string[];
}

export type AvatarHandlerDeps = AvatarProxyDeps;

function getRuntimeSiteUrl(): string | undefined {
  return typeof process !== 'undefined' ? process.env?.SITE_URL : undefined;
}

function getRuntimeAllowedCorsOrigins(): string | undefined {
  return typeof process !== 'undefined' ? process.env?.ALLOWED_CORS_ORIGINS : undefined;
}

function parseAllowedCorsOrigins(raw?: string | readonly string[]): ReadonlySet<string> {
  const result = new Set<string>();
  if (!raw) return result;

  const candidates = typeof raw === 'string' ? raw.split(',') : raw;
  for (const entry of candidates) {
    const trimmed = entry.trim();
    if (!trimmed || trimmed === '*') continue;

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      continue;
    }

    if (parsed.origin === 'null' || parsed.username || parsed.password) {
      continue;
    }

    const hostname = parsed.hostname.toLowerCase();
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1');

    if (isHttps || isLocalHttp) {
      result.add(parsed.origin);
    }
  }

  return result;
}

function buildCorsHeaders(allowedOrigin: string | null): Record<string, string> {
  if (allowedOrigin) {
    return {
      'Access-Control-Allow-Origin': allowedOrigin,
      Vary: 'Origin',
    };
  }
  return {
    Vary: 'Origin',
  };
}

export function resolveAllowedCorsOrigin(
  req: Request,
  siteUrl?: string,
  allowedCorsOrigins?: string | readonly string[],
): string | null {
  const rawOrigin = req.headers.get('origin');
  if (!rawOrigin) return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed) return null;

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsedOrigin.origin !== trimmed || parsedOrigin.origin === 'null') {
    return null;
  }

  const configuredSiteUrl = (siteUrl ?? getRuntimeSiteUrl() ?? SITE_URL).trim();
  try {
    const parsedSite = new URL(configuredSiteUrl);
    if (parsedOrigin.origin === parsedSite.origin) {
      return parsedOrigin.origin;
    }
  } catch {
    // Ignore malformed configured SITE_URL and fall back to default origins
  }

  const hostname = parsedOrigin.hostname.toLowerCase();
  if (parsedOrigin.protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1')) {
    return parsedOrigin.origin;
  }

  if (
    parsedOrigin.protocol === 'https:' &&
    hostname.endsWith('.vercel.app') &&
    hostname.length > '.vercel.app'.length &&
    parsedOrigin.port === ''
  ) {
    return parsedOrigin.origin;
  }

  const extraAllowedOrigins = parseAllowedCorsOrigins(
    allowedCorsOrigins !== undefined ? allowedCorsOrigins : getRuntimeAllowedCorsOrigins(),
  );
  if (extraAllowedOrigins.has(parsedOrigin.origin)) {
    return parsedOrigin.origin;
  }

  return null;
}

function createTimeoutSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal | undefined; cleanup: () => void } {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    if (!callerSignal) {
      return { signal: timeoutSignal, cleanup: () => {} };
    }
    if (typeof AbortSignal.any === 'function') {
      return { signal: AbortSignal.any([callerSignal, timeoutSignal]), cleanup: () => {} };
    }

    const controller = new AbortController();
    const onCallerAbort = () => controller.abort(callerSignal.reason);
    const onTimeoutAbort = () => controller.abort(timeoutSignal.reason);

    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else if (timeoutSignal.aborted) {
      controller.abort(timeoutSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      timeoutSignal.addEventListener('abort', onTimeoutAbort, { once: true });
    }

    return {
      signal: controller.signal,
      cleanup: () => {
        callerSignal.removeEventListener('abort', onCallerAbort);
        timeoutSignal.removeEventListener('abort', onTimeoutAbort);
      },
    };
  }

  const controller = new AbortController();
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) {
    controller.abort(callerSignal.reason);
  } else {
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

function jsonErrorResponse(
  error: string,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders,
      ...extraHeaders,
    },
  });
}

async function readBodyWithLimit(
  upstream: Response,
  maxBytes: number,
): Promise<
  { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; reason: 'too_large' | 'read_error' }
> {
  if (upstream.body) {
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;

        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false, reason: 'too_large' };
        }
        chunks.push(value);
      }
    } catch {
      await reader.cancel().catch(() => {});
      return { ok: false, reason: 'read_error' };
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes: combined };
  }

  try {
    const buf = new Uint8Array(await upstream.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
    return { ok: true, bytes: buf };
  } catch {
    return { ok: false, reason: 'read_error' };
  }
}

export function validateAvatarTargetUrl(
  rawUrl: string | null,
): { ok: true; url: URL } | { ok: false; status: number; error: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return { ok: false, status: 400, error: 'Missing required ?url= query parameter.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, status: 400, error: 'Invalid avatar URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, status: 403, error: 'Only HTTPS avatar URLs are allowed.' };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      status: 403,
      error: 'Embedded credentials are not allowed in avatar URLs.',
    };
  }

  if (parsed.port !== '') {
    return { ok: false, status: 403, error: 'Explicit ports are not allowed in avatar URLs.' };
  }

  if (!ALLOWED_AVATAR_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, status: 403, error: 'Avatar host is not allowed.' };
  }

  return { ok: true, url: parsed };
}

export async function handleAvatarProxyRequest(
  req: Request,
  deps: AvatarProxyDeps = {},
): Promise<Response> {
  const nowFn = deps.nowFn ?? Date.now;
  const startedAt = nowFn();
  const requestId = createRequestId();
  const allowedOrigin = resolveAllowedCorsOrigin(req, deps.siteUrl, deps.allowedCorsOrigins);
  const corsHeaders = buildCorsHeaders(allowedOrigin);

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders,
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  if (req.method !== 'GET') {
    logApiEvent({
      level: 'warn',
      route: '/api/avatar',
      event: 'method_not_allowed',
      requestId,
      status: 405,
      durationMs: nowFn() - startedAt,
      meta: { method: req.method },
    });
    return jsonErrorResponse('Method Not Allowed', 405, corsHeaders, { Allow: 'GET, OPTIONS' });
  }

  if (deps.rateLimit !== false) {
    const rl = await checkRateLimit(req, {
      keyPrefix: 'avatar',
      limit: 60,
      windowSeconds: 60,
      upstashUrl: deps.upstashUrl,
      upstashToken: deps.upstashToken,
      fetchFn: deps.upstashUrl && deps.upstashToken ? deps.fetchFn : undefined,
      nowFn,
    });
    if (!rl.allowed) {
      logApiEvent({
        level: 'warn',
        route: '/api/avatar',
        event: 'rate_limited',
        requestId,
        status: 429,
        durationMs: nowFn() - startedAt,
        meta: { retryAfterSec: rl.retryAfterSec },
      });
      const rlRes = rateLimitResponse(rl.retryAfterSec);
      const mergedHeaders = new Headers(rlRes.headers);
      for (const [k, v] of Object.entries(corsHeaders)) {
        mergedHeaders.set(k, v);
      }
      return new Response(rlRes.body, {
        status: rlRes.status,
        headers: mergedHeaders,
      });
    }
  }

  const reqUrl = new URL(req.url);
  const validated = validateAvatarTargetUrl(reqUrl.searchParams.get('url'));
  if (!validated.ok) {
    logApiEvent({
      level: 'warn',
      route: '/api/avatar',
      event: 'avatar_url_rejected',
      requestId,
      status: validated.status,
      durationMs: nowFn() - startedAt,
    });
    return jsonErrorResponse(validated.error, validated.status, corsHeaders);
  }

  const fetchFn = deps.fetchFn ?? fetch;
  const { signal, cleanup } = createTimeoutSignal(req.signal, AVATAR_FETCH_TIMEOUT_MS);

  let upstream: Response;
  let currentUrl = validated.url;

  try {
    for (let redirectCount = 0; ; redirectCount++) {
      try {
        upstream = await fetchFn(currentUrl.toString(), {
          redirect: 'manual',
          signal,
          headers: {
            'User-Agent': CHESS_WRAPPED_USER_AGENT,
            Accept: AVATAR_ACCEPT_HEADER,
          },
        });
      } catch {
        logApiEvent({
          level: 'error',
          route: '/api/avatar',
          event: 'avatar_upstream_fetch_error',
          requestId,
          status: 502,
          durationMs: nowFn() - startedAt,
        });
        return jsonErrorResponse('Failed to reach upstream avatar host.', 502, corsHeaders);
      }

      if (upstream.status >= 300 && upstream.status < 400) {
        await upstream.body?.cancel().catch(() => {});

        if (redirectCount >= MAX_AVATAR_REDIRECTS) {
          logApiEvent({
            level: 'warn',
            route: '/api/avatar',
            event: 'avatar_too_many_redirects',
            requestId,
            status: 502,
            durationMs: nowFn() - startedAt,
          });
          return jsonErrorResponse(
            'Too many redirects from upstream avatar host.',
            502,
            corsHeaders,
          );
        }

        const location = upstream.headers.get('Location');
        if (!location || !location.trim()) {
          logApiEvent({
            level: 'warn',
            route: '/api/avatar',
            event: 'avatar_redirect_missing_location',
            requestId,
            status: 502,
            durationMs: nowFn() - startedAt,
          });
          return jsonErrorResponse('Upstream redirect missing Location header.', 502, corsHeaders);
        }

        let resolvedTarget: string;
        try {
          resolvedTarget = new URL(location.trim(), currentUrl).toString();
        } catch {
          logApiEvent({
            level: 'warn',
            route: '/api/avatar',
            event: 'avatar_redirect_invalid_url',
            requestId,
            status: 502,
            durationMs: nowFn() - startedAt,
          });
          return jsonErrorResponse('Invalid upstream redirect target.', 502, corsHeaders);
        }

        const nextValidated = validateAvatarTargetUrl(resolvedTarget);
        if (!nextValidated.ok) {
          logApiEvent({
            level: 'warn',
            route: '/api/avatar',
            event: 'avatar_redirect_rejected',
            requestId,
            status: nextValidated.status,
            durationMs: nowFn() - startedAt,
          });
          return jsonErrorResponse(nextValidated.error, nextValidated.status, corsHeaders);
        }

        currentUrl = nextValidated.url;
        continue;
      }

      break;
    }

    if (!upstream.ok) {
      await upstream.body?.cancel().catch(() => {});
      const outStatus = upstream.status === 404 ? 404 : 502;
      logApiEvent({
        level: 'warn',
        route: '/api/avatar',
        event: 'avatar_upstream_status',
        requestId,
        status: outStatus,
        durationMs: nowFn() - startedAt,
        meta: { upstreamStatus: upstream.status },
      });
      return jsonErrorResponse(`Upstream returned ${upstream.status}.`, outStatus, corsHeaders);
    }

    const rawContentType = upstream.headers.get('Content-Type') ?? '';
    const normalizedContentType = rawContentType.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_AVATAR_MIME.has(normalizedContentType)) {
      await upstream.body?.cancel().catch(() => {});
      logApiEvent({
        level: 'warn',
        route: '/api/avatar',
        event: 'avatar_disallowed_mime',
        requestId,
        status: 502,
        durationMs: nowFn() - startedAt,
        meta: { mime: normalizedContentType || 'unknown' },
      });
      return jsonErrorResponse(
        'Upstream resource is not a supported raster image.',
        502,
        corsHeaders,
      );
    }

    const rawContentLength = upstream.headers.get('Content-Length');
    if (rawContentLength !== null && rawContentLength.trim() !== '') {
      const contentLength = Number(rawContentLength);
      if (Number.isFinite(contentLength) && contentLength > MAX_AVATAR_BYTES) {
        await upstream.body?.cancel().catch(() => {});
        logApiEvent({
          level: 'warn',
          route: '/api/avatar',
          event: 'avatar_too_large',
          requestId,
          status: 413,
          durationMs: nowFn() - startedAt,
        });
        return jsonErrorResponse('Avatar image exceeds 2 MB size limit.', 413, corsHeaders);
      }
    }

    const bodyResult = await readBodyWithLimit(upstream, MAX_AVATAR_BYTES);
    if (!bodyResult.ok) {
      if (bodyResult.reason === 'too_large') {
        logApiEvent({
          level: 'warn',
          route: '/api/avatar',
          event: 'avatar_too_large',
          requestId,
          status: 413,
          durationMs: nowFn() - startedAt,
        });
        return jsonErrorResponse('Avatar image exceeds 2 MB size limit.', 413, corsHeaders);
      }
      logApiEvent({
        level: 'error',
        route: '/api/avatar',
        event: 'avatar_read_error',
        requestId,
        status: 502,
        durationMs: nowFn() - startedAt,
      });
      return jsonErrorResponse('Failed to read upstream avatar image.', 502, corsHeaders);
    }

    logApiEvent({
      level: 'info',
      route: '/api/avatar',
      event: 'avatar_proxied',
      requestId,
      status: 200,
      durationMs: nowFn() - startedAt,
      meta: { mime: normalizedContentType, bytes: bodyResult.bytes.byteLength },
    });

    return new Response(bodyResult.bytes, {
      status: 200,
      headers: {
        'Content-Type': normalizedContentType,
        ...corsHeaders,
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=3600',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    });
  } finally {
    cleanup();
  }
}
