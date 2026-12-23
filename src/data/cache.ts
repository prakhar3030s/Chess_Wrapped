import { CACHE_TTL_MS, DEFAULT_MAX_GAMES } from '../config/constants.js';
import type {
  CachedUserSummary,
  ChessWrappedStats,
  FetchOptions,
  OpponentRecord,
} from '../types/index.js';
import { resolveTimeZone } from '../utils/timezone.js';
import { compactOpponentsForCache, compactStatsForCache } from './cacheCompaction.js';

export const CACHE_PREFIX = 'cw_summary_v1:';
export const CACHE_VERSION = 1 as const;
export { CACHE_TTL_MS };

export interface CacheKeyParams {
  chessComUser?: string;
  lichessUser?: string;
  year: number;
  timeZone: string;
  options?: FetchOptions;
}

function normalizeHandle(handle?: string): string {
  return (handle ?? '').trim().toLowerCase().replace(/^@/, '');
}

function getStorage(): Storage | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function getManagedKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(CACHE_PREFIX)) {
      keys.push(key);
    }
  }
  return keys;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isValidWrappedStats(value: unknown): value is ChessWrappedStats {
  if (!isPlainObject(value)) return false;

  if (
    typeof value.year !== 'number' ||
    !Number.isInteger(value.year) ||
    !isNonNegFiniteNumber(value.totalGames) ||
    !isNonNegFiniteNumber(value.wins) ||
    !isNonNegFiniteNumber(value.draws) ||
    !isNonNegFiniteNumber(value.losses) ||
    !isNonNegFiniteNumber(value.peakRating) ||
    typeof value.displayName !== 'string' ||
    typeof value.timeZone !== 'string'
  ) {
    return false;
  }

  if (
    !isPlainObject(value.timeSplit) ||
    !isNonNegFiniteNumber(value.timeSplit.bullet) ||
    !isNonNegFiniteNumber(value.timeSplit.blitz) ||
    !isNonNegFiniteNumber(value.timeSplit.rapid) ||
    !isNonNegFiniteNumber(value.timeSplit.daily)
  ) {
    return false;
  }

  if (!isPlainObject(value.platformSpeedStats)) {
    return false;
  }

  if (
    !Array.isArray(value.openings) ||
    !Array.isArray(value.heatmapDays) ||
    !Array.isArray(value.monthlyCounts)
  ) {
    return false;
  }

  if (
    !isPlainObject(value.archetype) ||
    typeof value.archetype.id !== 'string' ||
    typeof value.archetype.name !== 'string' ||
    typeof value.archetype.roast !== 'string'
  ) {
    return false;
  }

  return true;
}

function isValidCachedSummary(value: unknown): value is CachedUserSummary {
  if (!isPlainObject(value)) return false;
  const candidate = value as Partial<CachedUserSummary>;
  return (
    candidate.version === CACHE_VERSION &&
    typeof candidate.savedAt === 'number' &&
    Number.isFinite(candidate.savedAt) &&
    typeof candidate.cacheKey === 'string' &&
    isValidWrappedStats(candidate.stats) &&
    Array.isArray(candidate.opponents)
  );
}

/**
 * Builds a normalized, option-aware cache key for a user's wrapped summary.
 */
export function buildCacheKey(params: CacheKeyParams): string {
  const cc = normalizeHandle(params.chessComUser);
  const li = normalizeHandle(params.lichessUser);
  const tz = resolveTimeZone(params.timeZone);
  const includeUnrated = params.options?.includeUnrated ?? true;
  const includeVariants = params.options?.includeVariants ?? false;
  const includeAborted = params.options?.includeAborted ?? false;
  const maxGames = params.options?.maxGames ?? DEFAULT_MAX_GAMES;

  return [
    `${CACHE_PREFIX}${params.year}`,
    `cc=${encodeURIComponent(cc)}`,
    `li=${encodeURIComponent(li)}`,
    `tz=${encodeURIComponent(tz)}`,
    `u=${includeUnrated ? 1 : 0}`,
    `v=${includeVariants ? 1 : 0}`,
    `a=${includeAborted ? 1 : 0}`,
    `max=${maxGames}`,
  ].join('|');
}

/**
 * Reads a cached wrapped summary if present, valid (version 1), and within the 24h TTL.
 * Expired or corrupted entries are removed safely.
 */
export function readCachedSummary(
  cacheKey: string,
  nowMs: number = Date.now(),
): CachedUserSummary | null {
  const storage = getStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(cacheKey);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (!isValidCachedSummary(parsed) || parsed.cacheKey !== cacheKey) {
      storage.removeItem(cacheKey);
      return null;
    }

    if (nowMs - parsed.savedAt >= CACHE_TTL_MS) {
      storage.removeItem(cacheKey);
      return null;
    }

    return parsed;
  } catch {
    try {
      storage.removeItem(cacheKey);
    } catch {
      // Ignore storage cleanup errors
    }
    return null;
  }
}

/**
 * Removes expired or corrupted Chess Wrapped cache entries and returns the count cleared.
 */
export function clearExpiredCaches(nowMs: number = Date.now()): number {
  const storage = getStorage();
  if (!storage) return 0;

  let cleared = 0;
  try {
    const keys = getManagedKeys(storage);
    for (const key of keys) {
      try {
        const raw = storage.getItem(key);
        if (!raw) {
          storage.removeItem(key);
          cleared++;
          continue;
        }
        const parsed: unknown = JSON.parse(raw);
        if (!isValidCachedSummary(parsed) || nowMs - parsed.savedAt >= CACHE_TTL_MS) {
          storage.removeItem(key);
          cleared++;
        }
      } catch {
        try {
          storage.removeItem(key);
          cleared++;
        } catch {
          // Ignore individual remove errors
        }
      }
    }
  } catch {
    return cleared;
  }

  return cleared;
}

/**
 * Persists a wrapped summary (`stats` + `opponents`) to localStorage with 24h TTL metadata.
 * Gracefully evicts expired and oldest Chess Wrapped cache entries on QuotaExceededError.
 */
export function writeCachedSummary(
  cacheKey: string,
  stats: ChessWrappedStats,
  opponents: OpponentRecord[],
  nowMs: number = Date.now(),
): void {
  const storage = getStorage();
  if (!storage) return;

  const entry: CachedUserSummary = {
    version: CACHE_VERSION,
    savedAt: nowMs,
    cacheKey,
    stats: compactStatsForCache(stats),
    opponents: compactOpponentsForCache(opponents),
  };

  let serialized: string;
  try {
    serialized = JSON.stringify(entry);
  } catch {
    return;
  }

  try {
    storage.setItem(cacheKey, serialized);
    return;
  } catch {
    // Handle QuotaExceededError or write failure via eviction + single/progressive retry
  }

  try {
    clearExpiredCaches(nowMs);
    try {
      storage.setItem(cacheKey, serialized);
      return;
    } catch {
      // Still over quota; evict oldest Chess Wrapped entries
    }

    const candidates: Array<{ key: string; savedAt: number }> = [];
    for (const key of getManagedKeys(storage)) {
      if (key === cacheKey) continue;
      let savedAt = Number.NEGATIVE_INFINITY;
      try {
        const raw = storage.getItem(key);
        if (raw) {
          const parsed: unknown = JSON.parse(raw);
          if (isValidCachedSummary(parsed)) {
            savedAt = parsed.savedAt;
          }
        }
      } catch {
        savedAt = Number.NEGATIVE_INFINITY;
      }
      candidates.push({ key, savedAt });
    }

    candidates.sort((a, b) => a.savedAt - b.savedAt);

    for (const candidate of candidates) {
      try {
        storage.removeItem(candidate.key);
        storage.setItem(cacheKey, serialized);
        return;
      } catch {
        // Continue evicting older entries
      }
    }
  } catch {
    // Never throw from cache writes
  }
}
