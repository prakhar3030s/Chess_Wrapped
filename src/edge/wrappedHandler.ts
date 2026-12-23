import { DEFAULT_MAX_GAMES, EDGE_CACHE_TTL_SECONDS } from '../config/constants.js';
import { getDefaultSeasonYear, isSupportedSeasonYear, MIN_SEASON_YEAR } from '../config/season.js';
import { CHESS_WRAPPED_USER_AGENT } from '../config/site.js';
import { fetchChessComGames } from '../data/chessComClient.js';
import { fetchLichessGames } from '../data/lichessClient.js';
import { computeWrappedStatsWithOpponents } from '../engine/forensics.js';
import type { NormalizedGame, PlatformFetchResult, WorkerProgressPayload } from '../types/index.js';
import { getLocalDateParts, resolveTimeZone } from '../utils/timezone.js';
import {
  buildEdgeWrappedCacheKey,
  EDGE_CACHE_VERSION,
  type EdgeCachedWrappedPayload,
  type EdgeCacheStore,
} from './cacheStore.js';
import { createRequestId, logApiEvent } from './logger.js';
import { checkRateLimit, rateLimitResponse } from './rateLimit.js';

export interface WrappedEdgeHandlerDeps {
  cache?: EdgeCacheStore;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  rateLimit?: boolean;
  upstashUrl?: string;
  upstashToken?: string;
}

const HANDLE_REGEX = /^[a-zA-Z0-9_-]{1,30}$/;

function cleanHandle(raw: string | null): string {
  return (raw ?? '').trim().replace(/^@+/, '').trim();
}

export function formatSseEvent(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function withUserAgentFetch(
  baseFetch: typeof fetch,
  userAgent: string = CHESS_WRAPPED_USER_AGENT,
): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    if (!headers.has('User-Agent')) {
      headers.set('User-Agent', userAgent);
    }
    return baseFetch(input, {
      ...init,
      headers,
    });
  };
}

function jsonResponse(body: unknown, status: number, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

function parseRequestParams(req: Request):
  | {
      ok: true;
      chessCom: string;
      lichess: string;
      year: number;
      timeZone: string;
      wantsSse: boolean;
    }
  | { ok: false; error: string } {
  const url = new URL(req.url);
  const rawCc = url.searchParams.get('cc');
  const rawLi = url.searchParams.get('li');
  const chessCom = cleanHandle(rawCc);
  const lichess = cleanHandle(rawLi);

  if (rawCc !== null && rawCc.trim() !== '' && (!chessCom || !HANDLE_REGEX.test(chessCom))) {
    return {
      ok: false,
      error:
        'Invalid Chess.com username (?cc=): use 1-30 letters, digits, underscores, or hyphens.',
    };
  }
  if (rawLi !== null && rawLi.trim() !== '' && (!lichess || !HANDLE_REGEX.test(lichess))) {
    return {
      ok: false,
      error: 'Invalid Lichess username (?li=): use 1-30 letters, digits, underscores, or hyphens.',
    };
  }

  if (!chessCom && !lichess) {
    return {
      ok: false,
      error: 'Provide at least one username query parameter: ?cc=<chesscom> or ?li=<lichess>.',
    };
  }

  const rawYear = url.searchParams.get('y');
  let year: number;
  if (rawYear === null) {
    year = getDefaultSeasonYear();
  } else {
    const trimmedYear = rawYear.trim();
    const parsedYear = /^\d+$/.test(trimmedYear) ? Number(trimmedYear) : Number.NaN;
    if (!isSupportedSeasonYear(parsedYear)) {
      return {
        ok: false,
        error: `Season year (?y=) must be between ${MIN_SEASON_YEAR} and ${getDefaultSeasonYear()}.`,
      };
    }
    year = parsedYear;
  }

  const timeZone = resolveTimeZone(url.searchParams.get('tz') ?? 'UTC');
  const streamParam = url.searchParams.get('stream');
  const acceptHeader = req.headers.get('Accept') ?? '';
  const wantsSse =
    streamParam === '1' || (streamParam !== '0' && acceptHeader.includes('text/event-stream'));

  return { ok: true, chessCom, lichess, year, timeZone, wantsSse };
}

function sanitizeUpstreamErrorMessage(platform: string, code: string): string {
  if (code === 'NOT_FOUND') {
    return `${platform} player not found.`;
  }
  if (code === 'RATE_LIMITED') {
    return `${platform} API rate limit exceeded.`;
  }
  if (code === 'ABORTED') {
    return `${platform} request aborted.`;
  }
  return `${platform} upstream request failed.`;
}

async function computeEdgeWrappedPayload(params: {
  chessCom: string;
  lichess: string;
  year: number;
  timeZone: string;
  cacheKey: string;
  fetchFn: typeof fetch;
  nowFn: () => number;
  onProgress: (progress: WorkerProgressPayload) => void;
}): Promise<
  | { ok: true; payload: EdgeCachedWrappedPayload }
  | { ok: false; status: number; code: string; error: string }
> {
  const uaFetch = withUserAgentFetch(params.fetchFn, CHESS_WRAPPED_USER_AGENT);
  const warnings: string[] = [];
  const results: PlatformFetchResult[] = [];
  const errors: Array<{ platform: string; code: string; error: string }> = [];

  if (params.chessCom) {
    try {
      const ccRes = await fetchChessComGames(
        params.chessCom,
        params.year,
        { timeZone: params.timeZone, fetchFn: uaFetch },
        (p) => params.onProgress(p),
      );
      results.push(ccRes);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : 'API_ERROR';
      const safeMessage = sanitizeUpstreamErrorMessage('Chess.com', code);
      errors.push({ platform: 'Chess.com', code, error: safeMessage });
      warnings.push(`Chess.com unavailable: ${safeMessage}`);
    }
  }

  if (params.lichess) {
    try {
      const liRes = await fetchLichessGames(
        params.lichess,
        params.year,
        { timeZone: params.timeZone, fetchFn: uaFetch },
        (p) => params.onProgress(p),
      );
      results.push(liRes);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : 'API_ERROR';
      const safeMessage = sanitizeUpstreamErrorMessage('Lichess', code);
      errors.push({ platform: 'Lichess', code, error: safeMessage });
      warnings.push(`Lichess unavailable: ${safeMessage}`);
    }
  }

  if (results.length === 0) {
    const first = errors[0];
    const status = first?.code === 'NOT_FOUND' ? 404 : first?.code === 'RATE_LIMITED' ? 429 : 502;
    return {
      ok: false,
      status,
      code: first?.code ?? 'API_ERROR',
      error: errors.map((e) => e.error).join(' | ') || 'Upstream error.',
    };
  }

  const allGames: NormalizedGame[] = [];
  let resolvedCc: string | undefined;
  let resolvedLi: string | undefined;
  let avatarUrl: string | undefined;
  let truncated = false;
  let truncationLimit: number | undefined;

  for (const res of results) {
    if (res.profile.platform === 'chesscom') {
      resolvedCc = res.profile.username;
      if (res.profile.avatarUrl && !avatarUrl) {
        avatarUrl = res.profile.avatarUrl;
      }
    } else {
      resolvedLi = res.profile.username;
    }
    if (res.truncated) {
      truncated = true;
      truncationLimit ??= res.truncationLimit;
    }
    for (const g of res.games) {
      if (getLocalDateParts(g.timestamp, params.timeZone).year === params.year) {
        allGames.push(g);
      }
    }
  }

  if (allGames.length === 0) {
    return {
      ok: false,
      status: 404,
      code: 'NO_GAMES',
      error: `No ${params.year} games found in ${params.timeZone}.`,
    };
  }

  params.onProgress({
    phase: 'aggregating',
    message: `Computing forensics for ${allGames.length.toLocaleString('en-US')} games...`,
    gamesParsed: allGames.length,
    pct: 94,
  });

  const effectiveTruncationLimit = truncated ? (truncationLimit ?? DEFAULT_MAX_GAMES) : undefined;

  const { stats, opponents } = computeWrappedStatsWithOpponents({
    chessComHandle: resolvedCc,
    lichessHandle: resolvedLi,
    avatarUrl,
    year: params.year,
    timeZone: params.timeZone,
    games: allGames,
    truncated,
    truncationLimit: effectiveTruncationLimit,
  });

  const payload: EdgeCachedWrappedPayload = {
    version: EDGE_CACHE_VERSION,
    savedAt: params.nowFn(),
    cacheKey: params.cacheKey,
    stats,
    opponents,
    ...(warnings.length > 0 ? { warnings } : {}),
  };

  return { ok: true, payload };
}

export async function handleWrappedEdgeRequest(
  req: Request,
  deps: WrappedEdgeHandlerDeps = {},
): Promise<Response> {
  const nowFn = deps.nowFn ?? Date.now;
  const startedAt = nowFn();
  const requestId = createRequestId();

  if (req.method !== 'GET') {
    logApiEvent({
      level: 'warn',
      route: '/api/wrapped',
      event: 'method_not_allowed',
      requestId,
      status: 405,
      durationMs: nowFn() - startedAt,
      meta: { method: req.method },
    });
    return jsonResponse(
      { status: 405, code: 'METHOD_NOT_ALLOWED', error: 'Method Not Allowed' },
      405,
      { Allow: 'GET' },
    );
  }

  if (deps.rateLimit !== false) {
    const rl = await checkRateLimit(req, {
      keyPrefix: 'rl:wrapped',
      limit: 20,
      windowSeconds: 60,
      upstashUrl: deps.upstashUrl,
      upstashToken: deps.upstashToken,
      fetchFn: deps.upstashUrl && deps.upstashToken ? deps.fetchFn : undefined,
      nowFn,
    });
    if (!rl.allowed) {
      logApiEvent({
        level: 'warn',
        route: '/api/wrapped',
        event: 'rate_limited',
        requestId,
        status: 429,
        durationMs: nowFn() - startedAt,
        meta: { retryAfterSec: rl.retryAfterSec },
      });
      return rateLimitResponse(rl.retryAfterSec);
    }
  }

  const parsed = parseRequestParams(req);
  if (!parsed.ok) {
    logApiEvent({
      level: 'warn',
      route: '/api/wrapped',
      event: 'invalid_request',
      requestId,
      status: 400,
      durationMs: nowFn() - startedAt,
    });
    return jsonResponse({ status: 400, code: 'BAD_REQUEST', error: parsed.error }, 400);
  }

  const { chessCom, lichess, year, timeZone, wantsSse } = parsed;
  const cache = deps.cache;
  const fetchFn = deps.fetchFn ?? fetch;
  const cacheKey = buildEdgeWrappedCacheKey({ chessCom, lichess, year, timeZone });

  const cached = cache ? await cache.get(cacheKey) : null;
  if (cached) {
    logApiEvent({
      level: 'info',
      route: '/api/wrapped',
      event: wantsSse ? 'wrapped_sse_cache_hit' : 'wrapped_cache_hit',
      requestId,
      status: 200,
      cacheStatus: 'HIT',
      durationMs: nowFn() - startedAt,
      meta: { year, totalGames: cached.stats.totalGames },
    });
    if (wantsSse) {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const encoder = new TextEncoder();
          controller.enqueue(
            encoder.encode(
              formatSseEvent('progress', {
                phase: 'complete',
                message: 'Loaded from 24h Edge cache',
                gamesParsed: cached.stats.totalGames,
                pct: 100,
              }),
            ),
          );
          controller.enqueue(encoder.encode(formatSseEvent('result', { ...cached, cached: true })));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'X-Chess-Wrapped-Cache': 'HIT',
        },
      });
    }

    return jsonResponse({ ...cached, cached: true }, 200, {
      'Cache-Control': `public, s-maxage=${EDGE_CACHE_TTL_SECONDS}, stale-while-revalidate=3600`,
      'X-Chess-Wrapped-Cache': 'HIT',
    });
  }

  const missCacheStatus = cache ? 'MISS' : 'BYPASS';

  if (wantsSse) {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: string, data: unknown) => {
          controller.enqueue(encoder.encode(formatSseEvent(event, data)));
        };

        try {
          const outcome = await computeEdgeWrappedPayload({
            chessCom,
            lichess,
            year,
            timeZone,
            cacheKey,
            fetchFn,
            nowFn,
            onProgress: (p) => send('progress', p),
          });

          if (!outcome.ok) {
            logApiEvent({
              level: outcome.status >= 500 ? 'error' : 'warn',
              route: '/api/wrapped',
              event: 'wrapped_sse_error',
              requestId,
              status: outcome.status,
              cacheStatus: missCacheStatus,
              durationMs: nowFn() - startedAt,
              meta: { code: outcome.code, year },
            });
            send('error', {
              status: outcome.status,
              code: outcome.code,
              error: outcome.error,
            });
            controller.close();
            return;
          }

          const isPartial = Boolean(
            outcome.payload.warnings && outcome.payload.warnings.length > 0,
          );
          if (cache && !isPartial) {
            await cache.set(cacheKey, outcome.payload, EDGE_CACHE_TTL_SECONDS);
          }

          logApiEvent({
            level: 'info',
            route: '/api/wrapped',
            event: 'wrapped_sse_completed',
            requestId,
            status: 200,
            cacheStatus: missCacheStatus,
            durationMs: nowFn() - startedAt,
            meta: {
              year,
              totalGames: outcome.payload.stats.totalGames,
              partial: isPartial,
            },
          });

          send('result', { ...outcome.payload, cached: false });
          controller.close();
        } catch (err: unknown) {
          logApiEvent({
            level: 'error',
            route: '/api/wrapped',
            event: 'wrapped_sse_exception',
            requestId,
            status: 500,
            cacheStatus: missCacheStatus,
            durationMs: nowFn() - startedAt,
            error: err instanceof Error ? err.message : 'Unexpected server error.',
          });
          send('error', {
            status: 500,
            code: 'INTERNAL_ERROR',
            error: 'Unexpected server error.',
          });
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Chess-Wrapped-Cache': 'MISS',
      },
    });
  }

  const outcome = await computeEdgeWrappedPayload({
    chessCom,
    lichess,
    year,
    timeZone,
    cacheKey,
    fetchFn,
    nowFn,
    onProgress: () => {},
  });

  if (!outcome.ok) {
    logApiEvent({
      level: outcome.status >= 500 ? 'error' : 'warn',
      route: '/api/wrapped',
      event: 'wrapped_upstream_error',
      requestId,
      status: outcome.status,
      cacheStatus: missCacheStatus,
      durationMs: nowFn() - startedAt,
      meta: { code: outcome.code, year },
    });
    return jsonResponse(
      { status: outcome.status, code: outcome.code, error: outcome.error },
      outcome.status,
      {
        'Cache-Control': 'no-store',
      },
    );
  }

  const isPartial = Boolean(outcome.payload.warnings && outcome.payload.warnings.length > 0);
  if (cache && !isPartial) {
    await cache.set(cacheKey, outcome.payload, EDGE_CACHE_TTL_SECONDS);
  }

  logApiEvent({
    level: 'info',
    route: '/api/wrapped',
    event: 'wrapped_completed',
    requestId,
    status: 200,
    cacheStatus: missCacheStatus,
    durationMs: nowFn() - startedAt,
    meta: {
      year,
      totalGames: outcome.payload.stats.totalGames,
      partial: isPartial,
    },
  });

  return jsonResponse({ ...outcome.payload, cached: false }, 200, {
    'Cache-Control': isPartial
      ? 'public, s-maxage=120, stale-while-revalidate=300'
      : `public, s-maxage=${EDGE_CACHE_TTL_SECONDS}, stale-while-revalidate=3600`,
    'X-Chess-Wrapped-Cache': 'MISS',
  });
}
