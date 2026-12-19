import type { ChessWrappedStats, OpponentRecord } from '../types/index.js';
import { resolveTimeZone } from '../utils/timezone.js';

export const EDGE_CACHE_TTL_SECONDS = 24 * 60 * 60;
export const EDGE_CACHE_VERSION = 1;
export const CHESS_WRAPPED_USER_AGENT = 'ChessWrapped/2026 (+https://chesswrapped.com)';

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
  year: number;
  timeZone: string;
}

function normalizeHandle(raw?: string): string {
  return (raw ?? '').trim().toLowerCase().replace(/^@+/, '').trim();
}

export function buildEdgeWrappedCacheKey(params: EdgeCacheKeyParams): string {
  const cc = normalizeHandle(params.chessCom);
  const li = normalizeHandle(params.lichess);
  const tz = resolveTimeZone(params.timeZone);
  return [
    `cw:edge:v${EDGE_CACHE_VERSION}:${params.year}`,
    `cc=${encodeURIComponent(cc)}`,
    `li=${encodeURIComponent(li)}`,
    `tz=${encodeURIComponent(tz)}`,
  ].join('|');
}

function isValidPayload(value: unknown): value is EdgeCachedWrappedPayload {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<EdgeCachedWrappedPayload>;
  return (
    candidate.version === EDGE_CACHE_VERSION &&
    typeof candidate.savedAt === 'number' &&
    typeof candidate.cacheKey === 'string' &&
    Boolean(candidate.stats) &&
    typeof candidate.stats === 'object' &&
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
        value,
        expiresAtMs: nowFn() + ttlSeconds * 1000,
      });
    },
  };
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
        const res = await fetchFn(`${baseUrl}/get/${encodeURIComponent(key)}`, { headers });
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
        const serialized = JSON.stringify(value);
        const ttl = Math.max(1, Math.floor(ttlSeconds));
        await fetchFn(`${baseUrl}/set/${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            value: serialized,
            ex: ttl,
          }),
        });
      } catch {
        // Cache writes are best-effort so API responses never fail on Redis hiccups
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
        await kv.put(key, JSON.stringify(value), {
          expirationTtl: Math.max(60, Math.floor(ttlSeconds)),
        });
      } catch {
        // Best-effort cache write
      }
    },
  };
}
