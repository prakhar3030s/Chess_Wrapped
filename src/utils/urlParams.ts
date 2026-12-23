import { normalizeSeasonYear } from '../config/season.js';
import { getSiteUrl } from '../config/site.js';
import { THEME_ORDER } from '../themes/tokens.js';
import type { LegendId, SeasonYear, ThemeId } from '../types/index.js';

export interface WrappedUrlParams {
  cc: string;
  li: string;
  y: SeasonYear;
  theme: ThemeId;
  legend?: LegendId | null;
  hasExplicitHandle: boolean;
}

export interface RivalryUrlParams {
  mode: 'rivalry';
  p1cc: string;
  p1li: string;
  p2cc: string;
  p2li: string;
  year: SeasonYear;
  theme: ThemeId;
  hasBothPlayers: boolean;
}

const VALID_THEMES: ReadonlySet<ThemeId> = new Set(THEME_ORDER);
export const VALID_LEGEND_IDS: ReadonlySet<LegendId> = new Set([
  'hikaru',
  'gotham',
  'magnus',
  'rosen',
]);

function normalizeHandle(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^@+/, '').trim();
}

function normalizeLegendId(raw: string | null | undefined): LegendId | null {
  if (!raw) return null;
  const candidate = raw.trim().toLowerCase() as LegendId;
  return VALID_LEGEND_IDS.has(candidate) ? candidate : null;
}

function normalizeTheme(raw: string | null | undefined): ThemeId {
  if (raw && VALID_THEMES.has(raw as ThemeId)) {
    return raw as ThemeId;
  }
  return 'neon';
}

export function parseWrappedSearchParams(search: string): WrappedUrlParams {
  const cleanedSearch = search.startsWith('?') ? search.slice(1) : search;
  const sp = new URLSearchParams(cleanedSearch);

  const cc = normalizeHandle(sp.get('cc'));
  const li = normalizeHandle(sp.get('li'));
  const legend = normalizeLegendId(sp.get('legend'));
  const y = normalizeSeasonYear(sp.get('y'));
  const theme = normalizeTheme(sp.get('theme'));

  return {
    cc,
    li,
    y,
    theme,
    ...(legend ? { legend } : {}),
    hasExplicitHandle: Boolean(cc || li),
  };
}

export function buildWrappedSearchParams(params: {
  cc?: string;
  li?: string;
  legend?: LegendId | string | null;
  y?: number;
  theme?: ThemeId;
}): string {
  const sp = new URLSearchParams();
  const cc = normalizeHandle(params.cc);
  const li = normalizeHandle(params.li);
  const legend = normalizeLegendId(params.legend);

  if (legend) {
    sp.set('legend', legend);
  } else {
    if (cc) {
      sp.set('cc', cc);
    }
    if (li) {
      sp.set('li', li);
    }
  }
  if (params.y !== undefined) {
    sp.set('y', String(normalizeSeasonYear(params.y)));
  }
  if (params.theme !== undefined) {
    sp.set('theme', normalizeTheme(params.theme));
  }

  const query = sp.toString();
  return query ? `?${query}` : '';
}

export function syncUrlSearchParams(params: {
  cc?: string;
  li?: string;
  legend?: LegendId | string | null;
  y: number;
  theme: ThemeId;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const qs = buildWrappedSearchParams(params);
    const nextUrl = `${window.location.pathname}${qs}${window.location.hash}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore history API restrictions in sandboxed/non-browser environments
  }
}

function resolveOriginAndPathname(
  rawOriginInput?: string,
  rawPathnameInput?: string,
): { origin: string; pathname: string } {
  const rawOrigin =
    rawOriginInput !== undefined
      ? rawOriginInput
      : typeof window !== 'undefined'
        ? window.location?.origin
        : '';
  const cleanOrigin = rawOrigin && rawOrigin !== 'null' ? rawOrigin.trim().replace(/\/+$/, '') : '';
  const origin = cleanOrigin || getSiteUrl();

  const rawPathname =
    rawPathnameInput !== undefined
      ? rawPathnameInput
      : typeof window !== 'undefined'
        ? window.location?.pathname
        : '/';
  const collapsedPath = (rawPathname || '/').trim().replace(/\/{2,}/g, '/');
  const pathname = collapsedPath.startsWith('/') ? collapsedPath : `/${collapsedPath}`;

  return { origin, pathname };
}

export function buildShareableWrappedUrl(params: {
  cc?: string;
  li?: string;
  legend?: LegendId | string | null;
  y: number;
  theme: ThemeId;
  fallbackCc?: string;
  fallbackLi?: string;
  origin?: string;
  pathname?: string;
}): string {
  const cc = normalizeHandle(params.cc) || normalizeHandle(params.fallbackCc);
  const li = normalizeHandle(params.li) || normalizeHandle(params.fallbackLi);
  const qs = buildWrappedSearchParams({
    cc,
    li,
    legend: params.legend,
    y: params.y,
    theme: params.theme,
  });

  const { origin, pathname } = resolveOriginAndPathname(params.origin, params.pathname);
  return `${origin}${pathname}${qs}`;
}

export function parseRivalrySearchParams(search: string): RivalryUrlParams | null {
  const cleanedSearch = search.startsWith('?') ? search.slice(1) : search;
  const sp = new URLSearchParams(cleanedSearch);

  if (sp.get('mode')?.trim() !== 'rivalry') {
    return null;
  }

  const p1cc = normalizeHandle(sp.get('p1cc'));
  const p1li = normalizeHandle(sp.get('p1li'));
  const p2cc = normalizeHandle(sp.get('p2cc'));
  const p2li = normalizeHandle(sp.get('p2li'));
  const year = normalizeSeasonYear(sp.get('y'));
  const theme = normalizeTheme(sp.get('theme'));

  return {
    mode: 'rivalry',
    p1cc,
    p1li,
    p2cc,
    p2li,
    year,
    theme,
    hasBothPlayers: Boolean((p1cc || p1li) && (p2cc || p2li)),
  };
}

export function buildRivalrySearchParams(params: {
  p1cc?: string;
  p1li?: string;
  p2cc?: string;
  p2li?: string;
  y?: number;
  theme?: ThemeId;
}): string {
  const sp = new URLSearchParams();
  sp.set('mode', 'rivalry');

  const p1cc = normalizeHandle(params.p1cc);
  const p1li = normalizeHandle(params.p1li);
  const p2cc = normalizeHandle(params.p2cc);
  const p2li = normalizeHandle(params.p2li);

  if (p1cc) {
    sp.set('p1cc', p1cc);
  }
  if (p1li) {
    sp.set('p1li', p1li);
  }
  if (p2cc) {
    sp.set('p2cc', p2cc);
  }
  if (p2li) {
    sp.set('p2li', p2li);
  }
  if (params.y !== undefined) {
    sp.set('y', String(normalizeSeasonYear(params.y)));
  }
  if (params.theme !== undefined) {
    sp.set('theme', normalizeTheme(params.theme));
  }

  const query = sp.toString();
  return query ? `?${query}` : '';
}

export function syncRivalryUrlSearchParams(params: {
  p1cc?: string;
  p1li?: string;
  p2cc?: string;
  p2li?: string;
  y: number;
  theme: ThemeId;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const qs = buildRivalrySearchParams(params);
    const nextUrl = `${window.location.pathname}${qs}${window.location.hash}`;
    window.history.replaceState(null, '', nextUrl);
  } catch {
    // Ignore history API restrictions in sandboxed/non-browser environments
  }
}

export function buildShareableRivalryUrl(params: {
  p1cc?: string;
  p1li?: string;
  p2cc?: string;
  p2li?: string;
  y: number;
  theme: ThemeId;
  origin?: string;
  pathname?: string;
}): string {
  const qs = buildRivalrySearchParams({
    p1cc: params.p1cc,
    p1li: params.p1li,
    p2cc: params.p2cc,
    p2li: params.p2li,
    y: params.y,
    theme: params.theme,
  });

  const { origin, pathname } = resolveOriginAndPathname(params.origin, params.pathname);
  return `${origin}${pathname}${qs}`;
}
