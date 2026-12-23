import { EDGE_CACHE_TTL_SECONDS } from '../config/constants.js';
import { getDefaultSeasonYear } from '../config/season.js';
import { CHESS_WRAPPED_USER_AGENT } from '../config/site.js';
import { compactOpponentsForCache, compactStatsForCache } from '../data/cacheCompaction.js';
import type { ChessWrappedStats, OpponentRecord } from '../types/index.js';
import { resolveTimeZone } from '../utils/timezone.js';
import { logApiEvent } from './logger.js';

export const EDGE_CACHE_VERSION = 1;
export { CHESS_WRAPPED_USER_AGENT, EDGE_CACHE_TTL_SECONDS };

export interface EdgeCachedWrappedPayload {
  version: typeof EDGE_CACHE_VERSION;
  savedAt: number;
  cacheKey: string;
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
  warnings?: string[];
}

export interface EdgeCacheStore {
  get(key: string): Promise<EdgeCachedWrappedPayload | null>;
  set(key: string, value: EdgeCachedWrappedPayload, ttlSeconds?: number): Promise<void>;
}

export interface EdgeCacheKeyParams {
  chessCom?: string;
  lichess?: string;
  year?: number;
  timeZone: string;
}

function normalizeHandle(raw?: string): string {
  return (raw ?? '').trim().toLowerCase().replace(/^@+/, '').trim();
}

export function buildEdgeWrappedCacheKey(params: EdgeCacheKeyParams): string {
  const cc = normalizeHandle(params.chessCom);
  const li = normalizeHandle(params.lichess);
  const tz = resolveTimeZone(params.timeZone);
  const year = params.year ?? getDefaultSeasonYear();
  return [
    `cw:edge:v${EDGE_CACHE_VERSION}:${year}`,
    `cc=${encodeURIComponent(cc)}`,
    `li=${encodeURIComponent(li)}`,
    `tz=${encodeURIComponent(tz)}`,
  ].join('|');
}

function compactEdgePayload(payload: EdgeCachedWrappedPayload): EdgeCachedWrappedPayload {
  return {
    ...payload,
    stats: compactStatsForCache(payload.stats),
    opponents: compactOpponentsForCache(payload.opponents),
  };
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

function isValidPayload(value: unknown): value is EdgeCachedWrappedPayload {
  if (!isPlainObject(value)) return false;
  const candidate = value as Partial<EdgeCachedWrappedPayload>;
  return (
    candidate.version === EDGE_CACHE_VERSION &&
    typeof candidate.savedAt === 'number' &&
    Number.isFinite(candidate.savedAt) &&
    typeof candidate.cacheKey === 'string' &&
    isValidWrappedStats(candidate.stats) &&
    Array.isArray(candidate.opponents)
  );
}

interface MemoryEntry {
  value: EdgeCachedWrappedPayload;
  expiresAtMs: number;
}

export function createMemoryCacheStore(options?: {
  maxEntries?: number;
  nowFn?: () => number;
}): EdgeCacheStore {
  const maxEntries = Math.max(1, options?.maxEntries ?? 250);
  const nowFn = options?.nowFn ?? Date.now;
  const store = new Map<string, MemoryEntry>();

  return {
    async get(key: string): Promise<EdgeCachedWrappedPayload | null> {
      const entry = store.get(key);
      if (!entry) return null;
      if (nowFn() >= entry.expiresAtMs) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },

    async set(
      key: string,
      value: EdgeCachedWrappedPayload,
      ttlSeconds = EDGE_CACHE_TTL_SECONDS,
    ): Promise<void> {
      if (ttlSeconds <= 0) {
        store.delete(key);
        return;
      }
      if (!store.has(key) && store.size >= maxEntries) {
        const oldestKey = store.keys().next().value;
        if (typeof oldestKey === 'string') {
          store.delete(oldestKey);
        }
      }
      store.set(key, {
        value: compactEdgePayload(value),
        expiresAtMs: nowFn() + ttlSeconds * 1000,
      });
    },
  };
}

function createTimeoutSignal(timeoutMs: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}

export function createUpstashCacheStore(
  restUrl: string,
  restToken: string,
  fetchFn: typeof fetch = fetch,
): EdgeCacheStore {
  const baseUrl = restUrl.replace(/\/+$/, '');
  const headers = {
    Authorization: `Bearer ${restToken}`,
  };

  return {
    async get(key: string): Promise<EdgeCachedWrappedPayload | null> {
      try {
        const res = await fetchFn(`${baseUrl}/get/${encodeURIComponent(key)}`, {
          headers,
          signal: createTimeoutSignal(3000),
        });
        if (!res.ok) return null;
        const json = (await res.json()) as { result?: string | null };
        if (typeof json.result !== 'string' || !json.result) return null;
        const parsed: unknown = JSON.parse(json.result);
        return isValidPayload(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },

    async set(
      key: string,
      value: EdgeCachedWrappedPayload,
      ttlSeconds = EDGE_CACHE_TTL_SECONDS,
    ): Promise<void> {
      try {
        const serialized = JSON.stringify(compactEdgePayload(value));
        const ttl = Math.max(1, Math.floor(ttlSeconds));
        const res = await fetchFn(`${baseUrl}`, {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(['SET', key, serialized, 'EX', String(ttl)]),
          signal: createTimeoutSignal(3000),
        });
        if (!res.ok) {
          logApiEvent({
            level: 'error',
            route: 'cacheStore',
            event: 'upstash_cache_set_failed',
            status: res.status,
            key,
          });
        }
      } catch (err: unknown) {
        logApiEvent({
          level: 'error',
          route: 'cacheStore',
          event: 'upstash_cache_set_error',
          key,
          error: err instanceof Error ? err.message : 'Unknown cache write error',
        });
      }
    },
  };
}

export interface CloudflareKvNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export function createCloudflareKvStore(kv: CloudflareKvNamespaceLike): EdgeCacheStore {
  return {
    async get(key: string): Promise<EdgeCachedWrappedPayload | null> {
      try {
        const raw = await kv.get(key);
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        return isValidPayload(parsed) ? parsed : null;
      } catch {
        return null;
      }
    },

    async set(
      key: string,
      value: EdgeCachedWrappedPayload,
      ttlSeconds = EDGE_CACHE_TTL_SECONDS,
    ): Promise<void> {
      try {
        await kv.put(key, JSON.stringify(compactEdgePayload(value)), {
          expirationTtl: Math.max(60, Math.floor(ttlSeconds)),
        });
      } catch {
        // Best-effort cache write
      }
    },
  };
}
