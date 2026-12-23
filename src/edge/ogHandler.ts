import { EDGE_CACHE_TTL_SECONDS } from '../config/constants.js';
import { getDefaultSeasonYear, isSupportedSeasonYear, MIN_SEASON_YEAR } from '../config/season.js';
import { LEGENDS_SNAPSHOT } from '../data/legendsSnapshot.js';
import { THEME_ORDER } from '../themes/tokens.js';
import type { ChessWrappedStats, ThemeId } from '../types/index.js';
import { resolveTimeZone } from '../utils/timezone.js';
import { buildEdgeWrappedCacheKey, type EdgeCacheStore } from './cacheStore.js';
import { createRequestId, logApiEvent } from './logger.js';
import { renderOgCardPngWithMeta } from './ogCard.js';
import { checkRateLimit, rateLimitResponse } from './rateLimit.js';

export interface OgEdgeHandlerDeps {
  cache?: EdgeCacheStore;
  rateLimit?: boolean;
  upstashUrl?: string;
  upstashToken?: string;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

const VALID_THEMES: ReadonlySet<ThemeId> = new Set(THEME_ORDER);
const HANDLE_REGEX = /^[a-zA-Z0-9_-]{1,30}$/;

function cleanHandle(raw: string | null): string {
  return (raw ?? '').trim().replace(/^@+/, '').trim();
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

function findLegendStatsFallback(chessCom: string, lichess: string): ChessWrappedStats | null {
  const ccLower = chessCom.toLowerCase();
  const liLower = lichess.toLowerCase();
  for (const entry of LEGENDS_SNAPSHOT.legends) {
    const entryCc = entry.stats.chessComHandle.toLowerCase();
    const entryLi = entry.stats.lichessHandle.toLowerCase();
    if ((ccLower && entryCc === ccLower) || (liLower && entryLi === liLower)) {
      return entry.stats;
    }
  }
  return null;
}

export async function handleOgEdgeRequest(
  req: Request,
  deps: OgEdgeHandlerDeps = {},
): Promise<Response> {
  const nowFn = deps.nowFn ?? Date.now;
  const startedAt = nowFn();
  const requestId = createRequestId();

  if (req.method !== 'GET') {
    logApiEvent({
      level: 'warn',
      route: '/api/og',
      event: 'method_not_allowed',
      requestId,
      status: 405,
      durationMs: nowFn() - startedAt,
      meta: { method: req.method },
    });
    return jsonResponse({ error: 'Method Not Allowed' }, 405, { Allow: 'GET' });
  }

  if (deps.rateLimit !== false) {
    const rl = await checkRateLimit(req, {
      keyPrefix: 'og',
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
        route: '/api/og',
        event: 'rate_limited',
        requestId,
        status: 429,
        durationMs: nowFn() - startedAt,
        meta: { retryAfterSec: rl.retryAfterSec },
      });
      return rateLimitResponse(rl.retryAfterSec);
    }
  }

  const url = new URL(req.url);
  const rawCc = url.searchParams.get('cc');
  const rawLi = url.searchParams.get('li');
  const chessCom = cleanHandle(rawCc);
  const lichess = cleanHandle(rawLi);

  if (rawCc !== null && rawCc.trim() !== '' && (!chessCom || !HANDLE_REGEX.test(chessCom))) {
    logApiEvent({
      level: 'warn',
      route: '/api/og',
      event: 'invalid_request',
      requestId,
      status: 400,
      durationMs: nowFn() - startedAt,
    });
    return jsonResponse(
      {
        error:
          'Invalid Chess.com username (?cc=): use 1-30 letters, digits, underscores, or hyphens.',
      },
      400,
    );
  }
  if (rawLi !== null && rawLi.trim() !== '' && (!lichess || !HANDLE_REGEX.test(lichess))) {
    logApiEvent({
      level: 'warn',
      route: '/api/og',
      event: 'invalid_request',
      requestId,
      status: 400,
      durationMs: nowFn() - startedAt,
    });
    return jsonResponse(
      {
        error:
          'Invalid Lichess username (?li=): use 1-30 letters, digits, underscores, or hyphens.',
      },
      400,
    );
  }

  const rawYear = url.searchParams.get('y');
  let year: number;
  if (rawYear === null) {
    year = getDefaultSeasonYear();
  } else {
    const trimmedYear = rawYear.trim();
    const parsedYear = /^\d+$/.test(trimmedYear) ? Number(trimmedYear) : Number.NaN;
    if (!isSupportedSeasonYear(parsedYear)) {
      logApiEvent({
        level: 'warn',
        route: '/api/og',
        event: 'invalid_request',
        requestId,
        status: 400,
        durationMs: nowFn() - startedAt,
      });
      return jsonResponse(
        {
          error: `Season year (?y=) must be between ${MIN_SEASON_YEAR} and ${getDefaultSeasonYear()}.`,
        },
        400,
      );
    }
    year = parsedYear;
  }
  const rawTheme = url.searchParams.get('theme') as ThemeId | null;
  const themeId: ThemeId = rawTheme && VALID_THEMES.has(rawTheme) ? rawTheme : 'neon';
  const timeZone = resolveTimeZone(url.searchParams.get('tz') ?? 'UTC');

  let stats: ChessWrappedStats | null = null;
  let cacheStatus: string = 'BYPASS';
  if ((chessCom || lichess) && deps.cache) {
    const cacheKey = buildEdgeWrappedCacheKey({ chessCom, lichess, year, timeZone });
    const cached = await deps.cache.get(cacheKey);
    if (cached) {
      stats = cached.stats;
      cacheStatus = 'HIT';
    } else {
      cacheStatus = 'MISS';
    }
  }

  if (!stats && (chessCom || lichess)) {
    stats = findLegendStatsFallback(chessCom, lichess);
  }

  const { bytes, fallback } = await renderOgCardPngWithMeta({ stats, themeId, year });
  logApiEvent({
    level: fallback ? 'warn' : 'info',
    route: '/api/og',
    event: 'og_rendered',
    requestId,
    status: 200,
    cacheStatus,
    durationMs: nowFn() - startedAt,
    meta: { ogType: stats ? 'PLAYER' : 'DEFAULT', fallback, themeId, year },
  });

  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': 'image/png',
      'Cache-Control': `public, max-age=3600, s-maxage=${EDGE_CACHE_TTL_SECONDS}, stale-while-revalidate=3600`,
      'X-Content-Type-Options': 'nosniff',
      'X-Chess-Wrapped-OG': stats ? 'PLAYER' : 'DEFAULT',
      'X-Chess-Wrapped-OG-Fallback': fallback ? '1' : '0',
    },
  });
}
