import { LEGENDS_SNAPSHOT } from '../data/legendsSnapshot.js';
import { THEME_ORDER } from '../themes/tokens.js';
import type { ChessWrappedStats, ThemeId } from '../types/index.js';
import { resolveTimeZone } from '../utils/timezone.js';
import { buildEdgeWrappedCacheKey, type EdgeCacheStore } from './cacheStore.js';
import { renderOgCardSvg } from './ogCard.js';

export interface OgEdgeHandlerDeps {
  cache?: EdgeCacheStore;
}

const VALID_THEMES: ReadonlySet<ThemeId> = new Set(THEME_ORDER);

function cleanHandle(raw: string | null): string {
  return (raw ?? '').trim().replace(/^@+/, '').trim();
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
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET' },
    });
  }

  const url = new URL(req.url);
  const chessCom = cleanHandle(url.searchParams.get('cc'));
  const lichess = cleanHandle(url.searchParams.get('li'));
  const rawYear = Number(url.searchParams.get('y'));
  const year = rawYear === 2025 ? 2025 : 2026;
  const rawTheme = url.searchParams.get('theme') as ThemeId | null;
  const themeId: ThemeId = rawTheme && VALID_THEMES.has(rawTheme) ? rawTheme : 'neon';
  const timeZone = resolveTimeZone(url.searchParams.get('tz') ?? 'UTC');

  let stats: ChessWrappedStats | null = null;
  if ((chessCom || lichess) && deps.cache) {
    const cacheKey = buildEdgeWrappedCacheKey({ chessCom, lichess, year, timeZone });
    const cached = await deps.cache.get(cacheKey);
    if (cached) {
      stats = cached.stats;
    }
  }

  if (!stats && (chessCom || lichess)) {
    stats = findLegendStatsFallback(chessCom, lichess);
  }

  const svg = renderOgCardSvg({ stats, themeId, year });
  return new Response(svg, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=3600',
      'X-Content-Type-Options': 'nosniff',
      'X-Chess-Wrapped-OG': stats ? 'PLAYER' : 'DEFAULT',
    },
  });
}
