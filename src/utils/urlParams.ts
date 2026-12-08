import type { ThemeId } from '../types';

export interface WrappedUrlParams {
  cc: string;
  li: string;
  y: 2025 | 2026;
  theme: ThemeId;
  hasExplicitHandle: boolean;
}

const VALID_THEMES: ReadonlySet<ThemeId> = new Set(['neon', 'editorial', 'felt', 'midnight']);

function normalizeHandle(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw.trim().replace(/^@+/, '').trim();
}

function normalizeYear(raw: number | string | null | undefined): 2025 | 2026 {
  if (raw === 2025 || raw === '2025') return 2025;
  return 2026;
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
  const y = normalizeYear(sp.get('y'));
  const theme = normalizeTheme(sp.get('theme'));

  return {
    cc,
    li,
    y,
    theme,
    hasExplicitHandle: Boolean(cc || li),
  };
}

export function buildWrappedSearchParams(params: {
  cc?: string;
  li?: string;
  y?: number;
  theme?: ThemeId;
}): string {
  const sp = new URLSearchParams();
  const cc = normalizeHandle(params.cc);
  const li = normalizeHandle(params.li);

  if (cc) {
    sp.set('cc', cc);
  }
  if (li) {
    sp.set('li', li);
  }
  if (params.y !== undefined) {
    sp.set('y', String(normalizeYear(params.y)));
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

export function buildShareableWrappedUrl(params: {
  cc?: string;
  li?: string;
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
    y: params.y,
    theme: params.theme,
  });

  const rawOrigin =
    params.origin !== undefined
      ? params.origin
      : typeof window !== 'undefined'
        ? window.location?.origin
        : '';
  const cleanOrigin = rawOrigin && rawOrigin !== 'null' ? rawOrigin.trim().replace(/\/+$/, '') : '';
  const origin = cleanOrigin || 'https://chesswrapped.com';

  const rawPathname =
    params.pathname !== undefined
      ? params.pathname
      : typeof window !== 'undefined'
        ? window.location?.pathname
        : '/';
  const collapsedPath = (rawPathname || '/').trim().replace(/\/{2,}/g, '/');
  const pathname = collapsedPath.startsWith('/') ? collapsedPath : `/${collapsedPath}`;

  return `${origin}${pathname}${qs}`;
}
