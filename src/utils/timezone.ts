const WEEKDAY_TO_DOW: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const MONTH_ABBR = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

const FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();
const VALID_TZ_CACHE = new Map<string, boolean>();
const MAX_FORMATTER_CACHE_SIZE = 64;
const MAX_VALID_TZ_CACHE_SIZE = 256;

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  const existing = FORMATTER_CACHE.get(timeZone);
  if (existing) {
    FORMATTER_CACHE.delete(timeZone);
    FORMATTER_CACHE.set(timeZone, existing);
    return existing;
  }
  if (FORMATTER_CACHE.size >= MAX_FORMATTER_CACHE_SIZE) {
    const oldestKey = FORMATTER_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      FORMATTER_CACHE.delete(oldestKey);
    }
  }
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  FORMATTER_CACHE.set(timeZone, fmt);
  return fmt;
}

function isValidTimeZone(tz: string): boolean {
  const cached = VALID_TZ_CACHE.get(tz);
  if (cached !== undefined) {
    VALID_TZ_CACHE.delete(tz);
    VALID_TZ_CACHE.set(tz, cached);
    return cached;
  }

  let valid = false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    valid = true;
  } catch {
    valid = false;
  }

  if (VALID_TZ_CACHE.size >= MAX_VALID_TZ_CACHE_SIZE) {
    const oldestKey = VALID_TZ_CACHE.keys().next().value;
    if (oldestKey !== undefined) {
      VALID_TZ_CACHE.delete(oldestKey);
    }
  }
  VALID_TZ_CACHE.set(tz, valid);
  return valid;
}

/**
 * Resolves a valid IANA time zone name, falling back to browser/runtime timezone or 'UTC'.
 */
export function resolveTimeZone(preferred?: string): string {
  const candidate = preferred?.trim();
  if (candidate && isValidTimeZone(candidate)) {
    return candidate;
  }
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (resolved && isValidTimeZone(resolved)) {
      return resolved;
    }
  } catch {
    // Fallback to UTC
  }
  return 'UTC';
}

export interface LocalDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dow: number;
}

function extractRawParts(
  timestampMs: number,
  timeZone: string,
): LocalDateParts & { second: number } {
  const resolvedTz = resolveTimeZone(timeZone);
  const parts = getPartsFormatter(resolvedTz).formatToParts(new Date(timestampMs));

  let year = 1970;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  let dow = 0;

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = Number(part.value);
        break;
      case 'month':
        month = Number(part.value);
        break;
      case 'day':
        day = Number(part.value);
        break;
      case 'hour': {
        const h = Number(part.value);
        hour = h === 24 ? 0 : h;
        break;
      }
      case 'minute':
        minute = Number(part.value);
        break;
      case 'second':
        second = Number(part.value);
        break;
      case 'weekday':
        dow = WEEKDAY_TO_DOW[part.value] ?? 0;
        break;
      default:
        break;
    }
  }

  return { year, month, day, hour, minute, second, dow };
}

/**
 * Extracts local calendar/clock components for `timestampMs` in `timeZone`.
 */
export function getLocalDateParts(timestampMs: number, timeZone: string): LocalDateParts {
  const { year, month, day, hour, minute, dow } = extractRawParts(timestampMs, timeZone);
  return { year, month, day, hour, minute, dow };
}

/**
 * Formats a timestamp in the user's local timezone (e.g. "Oct 18 • 1:52 AM").
 */
export function formatLocalDateStr(timestampMs: number, timeZone: string): string {
  const { month, day, hour, minute } = getLocalDateParts(timestampMs, timeZone);
  const monthLabel = MONTH_ABBR[month - 1] ?? 'Jan';
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  const minPadded = String(minute).padStart(2, '0');
  return `${monthLabel} ${day} • ${hour12}:${minPadded} ${period}`;
}

function localMidnightToUtcMs(year: number, month: number, day: number, timeZone: string): number {
  const targetLocalMs = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  let candidate = targetLocalMs;

  for (let i = 0; i < 3; i++) {
    const p = extractRawParts(candidate, timeZone);
    const observedLocalMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    const diff = targetLocalMs - observedLocalMs;
    if (diff === 0) break;
    candidate += diff;
  }

  return candidate;
}

/**
 * Computes exact epoch ms `[startMs, endMs]` covering `year-01-01 00:00:00.000`
 * through `year-12-31 23:59:59.999` in `timeZone`.
 */
export function getYearDateRangeMs(
  year: number,
  timeZone: string,
): { startMs: number; endMs: number } {
  const resolvedTz = resolveTimeZone(timeZone);
  const startMs = localMidnightToUtcMs(year, 1, 1, resolvedTz);
  const nextYearStartMs = localMidnightToUtcMs(year + 1, 1, 1, resolvedTz);
  return {
    startMs,
    endMs: nextYearStartMs - 1,
  };
}
