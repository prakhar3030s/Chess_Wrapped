export const DEFAULT_SITE_URL = 'https://chesswrapped.com';

interface ViteSiteEnv {
  VITE_SITE_URL?: unknown;
}

function readViteSiteUrl(): string | undefined {
  try {
    const env = (import.meta as unknown as { env?: ViteSiteEnv }).env;
    return typeof env?.VITE_SITE_URL === 'string' ? env.VITE_SITE_URL : undefined;
  } catch {
    return undefined;
  }
}

function readProcessSiteUrl(): string | undefined {
  try {
    if (typeof process !== 'undefined' && process.env) {
      const value = process.env.SITE_URL;
      return typeof value === 'string' ? value : undefined;
    }
  } catch {
    // Ignore restricted process access
  }
  return undefined;
}

function normalizeSiteUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function extractHostname(siteUrl: string): string {
  try {
    return new URL(siteUrl).hostname || 'chesswrapped.com';
  } catch {
    return 'chesswrapped.com';
  }
}

export function getSiteUrl(): string {
  const viteSiteUrl = normalizeSiteUrl(readViteSiteUrl());
  if (viteSiteUrl) {
    return viteSiteUrl;
  }
  const nodeSiteUrl = normalizeSiteUrl(readProcessSiteUrl());
  if (nodeSiteUrl) {
    return nodeSiteUrl;
  }
  return DEFAULT_SITE_URL;
}

export const SITE_URL = getSiteUrl();
export const SITE_DOMAIN = extractHostname(SITE_URL);
export const SITE_DISPLAY_HOST = SITE_DOMAIN.toUpperCase();
export const CHESS_WRAPPED_USER_AGENT = `ChessWrapped/1.0.0 (+${SITE_URL})`;
