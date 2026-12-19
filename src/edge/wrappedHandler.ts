import { fetchChessComGames } from '../data/chessComClient.js';
import { fetchLichessGames } from '../data/lichessClient.js';
import { computeWrappedStats } from '../engine/forensics.js';
import { extractOpponentRecords } from '../engine/rivalry.js';
import type { NormalizedGame, PlatformFetchResult, WorkerProgressPayload } from '../types/index.js';
import { getLocalDateParts, resolveTimeZone } from '../utils/timezone.js';
import {
  buildEdgeWrappedCacheKey,
  CHESS_WRAPPED_USER_AGENT,
  EDGE_CACHE_TTL_SECONDS,
  EDGE_CACHE_VERSION,
  type EdgeCachedWrappedPayload,
  type EdgeCacheStore,
} from './cacheStore.js';

export interface WrappedEdgeHandlerDeps {
  cache?: EdgeCacheStore;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

const VALID_YEARS = new Set([2025, 2026]);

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
  const chessCom = cleanHandle(url.searchParams.get('cc'));
  const lichess = cleanHandle(url.searchParams.get('li'));
  if (!chessCom && !lichess) {
    return {
      ok: false,
      error: 'Provide at least one username query parameter: ?cc=<chesscom> or ?li=<lichess>.',
    };
  }

  const rawYear = url.searchParams.get('y');
  const year = rawYear ? Number(rawYear) : 2026;
  if (!Number.isInteger(year) || !VALID_YEARS.has(year)) {
    return {
      ok: false,
      error: 'Season year (?y=) must be 2025 or 2026.',
    };
  }

  const timeZone = resolveTimeZone(url.searchParams.get('tz') ?? 'UTC');
  const streamParam = url.searchParams.get('stream');
  const acceptHeader = req.headers.get('Accept') ?? '';
  const wantsSse =
    streamParam === '1' || (streamParam !== '0' && acceptHeader.includes('text/event-stream'));

  return { ok: true, chessCom, lichess, year, timeZone, wantsSse };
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
  | { ok: false; status: number; code: string; message: string }
> {
  const uaFetch = withUserAgentFetch(params.fetchFn, CHESS_WRAPPED_USER_AGENT);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = uaFetch;
  const warnings: string[] = [];
  const results: PlatformFetchResult[] = [];
  const errors: Array<{ platform: string; status?: number; code?: string; message: string }> = [];

  try {
    if (params.chessCom) {
      try {
        const ccRes = await fetchChessComGames(
          params.chessCom,
          params.year,
          { timeZone: params.timeZone },
          (p) => params.onProgress(p),
        );
        results.push(ccRes);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Chess.com fetch failed.';
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : 'API_ERROR';
        errors.push({ platform: 'Chess.com', code, message });
        warnings.push(`Chess.com unavailable: ${message}`);
      }
    }

    if (params.lichess) {
      try {
        const liRes = await fetchLichessGames(
          params.lichess,
          params.year,
          { timeZone: params.timeZone },
          (p) => params.onProgress(p),
        );
        results.push(liRes);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Lichess fetch failed.';
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : 'API_ERROR';
        errors.push({ platform: 'Lichess', code, message });
        warnings.push(`Lichess unavailable: ${message}`);
      }
    }
  } finally {
    globalThis.fetch = previousFetch;
  }

  if (results.length === 0) {
    const first = errors[0];
    const status = first?.code === 'NOT_FOUND' ? 404 : first?.code === 'RATE_LIMITED' ? 429 : 502;
    return {
      ok: false,
      status,
      code: first?.code ?? 'API_ERROR',
      message: errors.map((e) => `${e.platform}: ${e.message}`).join(' | ') || 'Upstream error.',
    };
  }

  const allGames: NormalizedGame[] = [];
  let resolvedCc: string | undefined;
  let resolvedLi: string | undefined;
  let avatarUrl: string | undefined;
  let truncated = false;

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
      message: `No ${params.year} games found in ${params.timeZone}.`,
    };
  }

  params.onProgress({
    phase: 'aggregating',
    message: `Computing forensics for ${allGames.length.toLocaleString('en-US')} games...`,
    gamesParsed: allGames.length,
    pct: 94,
  });

  const stats = computeWrappedStats({
    chessComHandle: resolvedCc,
    lichessHandle: resolvedLi,
    avatarUrl,
    year: params.year,
    timeZone: params.timeZone,
    games: allGames,
    truncated,
  });

  const opponents = extractOpponentRecords(allGames);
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
  if (req.method !== 'GET') {
    return jsonResponse({ error: 'Method Not Allowed' }, 405, { Allow: 'GET' });
  }

  const parsed = parseRequestParams(req);
  if (!parsed.ok) {
    return jsonResponse({ error: parsed.error }, 400);
  }

  const { chessCom, lichess, year, timeZone, wantsSse } = parsed;
  const cache = deps.cache;
  const fetchFn = deps.fetchFn ?? fetch;
  const nowFn = deps.nowFn ?? Date.now;
  const cacheKey = buildEdgeWrappedCacheKey({ chessCom, lichess, year, timeZone });

  const cached = cache ? await cache.get(cacheKey) : null;
  if (cached) {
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
      'Cache-Control': 'public, s-maxage=86400, stale-while-revalidate=3600',
      'X-Chess-Wrapped-Cache': 'HIT',
    });
  }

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
            send('error', {
              status: outcome.status,
              code: outcome.code,
              message: outcome.message,
            });
            controller.close();
            return;
          }

          if (cache && (!outcome.payload.warnings || outcome.payload.warnings.length === 0)) {
            await cache.set(cacheKey, outcome.payload, EDGE_CACHE_TTL_SECONDS);
          }

          send('result', { ...outcome.payload, cached: false });
          controller.close();
        } catch (err: unknown) {
          send('error', {
            status: 500,
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Unexpected Edge error',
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
        Connection: 'keep-alive',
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
    return jsonResponse({ code: outcome.code, error: outcome.message }, outcome.status, {
      'Cache-Control': 'no-store',
    });
  }

  const isPartial = Boolean(outcome.payload.warnings && outcome.payload.warnings.length > 0);
  if (cache && !isPartial) {
    await cache.set(cacheKey, outcome.payload, EDGE_CACHE_TTL_SECONDS);
  }

  return jsonResponse({ ...outcome.payload, cached: false }, 200, {
    'Cache-Control': isPartial
      ? 'public, s-maxage=120, stale-while-revalidate=300'
      : 'public, s-maxage=86400, stale-while-revalidate=3600',
    'X-Chess-Wrapped-Cache': 'MISS',
  });
}
