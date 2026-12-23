export const MIN_SEASON_YEAR = 2025;

interface ViteSeasonEnv {
  VITE_DEFAULT_SEASON_YEAR?: unknown;
}

function readViteSeasonOverride(): string | undefined {
  try {
    const env = (import.meta as unknown as { env?: ViteSeasonEnv }).env;
    return typeof env?.VITE_DEFAULT_SEASON_YEAR === 'string'
      ? env.VITE_DEFAULT_SEASON_YEAR
      : undefined;
  } catch {
    return undefined;
  }
}

function readProcessSeasonOverride(): string | undefined {
  try {
    if (typeof process !== 'undefined' && process.env) {
      const value = process.env.DEFAULT_SEASON_YEAR;
      return typeof value === 'string' ? value : undefined;
    }
  } catch {
    // Ignore restricted process access
  }
  return undefined;
}

function parseOverrideYear(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d{4}$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < MIN_SEASON_YEAR) {
    return null;
  }
  return parsed;
}

function resolveValidDate(now: Date): Date {
  return now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
}

export function getDefaultSeasonYear(now: Date = new Date()): number {
  const viteOverride = parseOverrideYear(readViteSeasonOverride());
  if (viteOverride !== null) {
    return viteOverride;
  }
  const nodeOverride = parseOverrideYear(readProcessSeasonOverride());
  if (nodeOverride !== null) {
    return nodeOverride;
  }
  const safeNow = resolveValidDate(now);
  return Math.max(MIN_SEASON_YEAR, safeNow.getUTCFullYear());
}

export function getSupportedSeasonYears(now: Date = new Date()): number[] {
  const maxYear = getDefaultSeasonYear(now);
  const years: number[] = [];
  for (let year = maxYear; year >= MIN_SEASON_YEAR; year--) {
    years.push(year);
  }
  return years;
}

export function isSupportedSeasonYear(year: number, now: Date = new Date()): boolean {
  return Number.isInteger(year) && year >= MIN_SEASON_YEAR && year <= getDefaultSeasonYear(now);
}

export function normalizeSeasonYear(raw: unknown, now: Date = new Date()): number {
  let parsed = Number.NaN;
  if (typeof raw === 'number') {
    parsed = raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      parsed = Number(trimmed);
    }
  }

  if (isSupportedSeasonYear(parsed, now)) {
    return parsed;
  }
  return getDefaultSeasonYear(now);
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function getSeasonDateBoundsUtc(year: number): {
  startMs: number;
  endMs: number;
  daysInYear: number;
} {
  const startMs = Date.UTC(year, 0, 1, 0, 0, 0, 0);
  const endMs = Date.UTC(year, 11, 31, 23, 59, 59, 999);
  return {
    startMs,
    endMs,
    daysInYear: isLeapYear(year) ? 366 : 365,
  };
}
