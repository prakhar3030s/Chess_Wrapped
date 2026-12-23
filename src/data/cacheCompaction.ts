import type {
  ChessWrappedStats,
  OpponentRecord,
  PlatformSpeedKey,
  PlatformSpeedStat,
} from '../types/index.js';

export const DEFAULT_MAX_CACHED_OPPONENTS = 500;

/**
 * Sorts opponent records deterministically by games descending, then recency
 * descending, then handle ascending, and caps the list at `maxCount`.
 */
export function compactOpponentsForCache(
  opponents: readonly OpponentRecord[],
  maxCount: number = DEFAULT_MAX_CACHED_OPPONENTS,
): OpponentRecord[] {
  const limit = Number.isFinite(maxCount)
    ? Math.max(0, Math.floor(maxCount))
    : DEFAULT_MAX_CACHED_OPPONENTS;
  if (limit === 0 || opponents.length === 0) {
    return [];
  }

  return [...opponents]
    .sort((a, b) => {
      if (b.games !== a.games) return b.games - a.games;
      if (b.lastTimestamp !== a.lastTimestamp) return b.lastTimestamp - a.lastTimestamp;
      const handleCmp = a.oppLower.localeCompare(b.oppLower);
      if (handleCmp !== 0) return handleCmp;
      return a.platform.localeCompare(b.platform);
    })
    .slice(0, limit);
}

/**
 * Strips bulky per-game rating `history[]` arrays from `platformSpeedStats`
 * while preserving all summary counters (`peakRating`, `startRating`, `endRating`,
 * `eloDelta`, `games`, `wins`, `draws`, `losses`) and compacting any attached
 * `opponents` array.
 */
export function compactStatsForCache(
  stats: ChessWrappedStats,
  maxOpponents: number = DEFAULT_MAX_CACHED_OPPONENTS,
): ChessWrappedStats {
  const compactedSpeedStats: Partial<Record<PlatformSpeedKey, PlatformSpeedStat>> = {};
  for (const [key, bucket] of Object.entries(stats.platformSpeedStats) as Array<
    [PlatformSpeedKey, PlatformSpeedStat | undefined]
  >) {
    if (!bucket) continue;
    compactedSpeedStats[key] = {
      ...bucket,
      history: [],
    };
  }

  const maybeWithOpponents = stats as ChessWrappedStats & { opponents?: OpponentRecord[] };
  const compacted: ChessWrappedStats & { opponents?: OpponentRecord[] } = {
    ...stats,
    platformSpeedStats: compactedSpeedStats,
  };

  if (Array.isArray(maybeWithOpponents.opponents)) {
    compacted.opponents = compactOpponentsForCache(maybeWithOpponents.opponents, maxOpponents);
  }

  return compacted;
}
