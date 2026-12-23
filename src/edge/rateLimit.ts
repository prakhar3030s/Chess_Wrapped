export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export interface RateLimitOptions {
  keyPrefix: string;
  limit: number;
  windowSeconds: number;
  upstashUrl?: string;
  upstashToken?: string;
  fetchFn?: typeof fetch;
  nowFn?: () => number;
}

const MAX_MEMORY_KEYS = 5000;

interface MemoryWindowEntry {
  count: number;
  resetAtMs: number;
}

const memoryWindows = new Map<string, MemoryWindowEntry>();

function createTimeoutSignal(timeoutMs: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}

export function extractClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first;
  }

  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  return 'unknown';
}

export function rateLimitResponse(retryAfterSec: number): Response {
  const retryAfter = Math.max(1, Math.ceil(retryAfterSec));
  return new Response(
    JSON.stringify({
      code: 'RATE_LIMITED',
      error: 'Too many requests. Please slow down and try again shortly.',
      retryAfterSec: retryAfter,
    }),
    {
      status: 429,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Retry-After': String(retryAfter),
        'X-RateLimit-Remaining': '0',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    },
  );
}

function checkMemoryRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  nowMs: number,
): RateLimitResult {
  const existing = memoryWindows.get(key);
  if (existing && nowMs < existing.resetAtMs) {
    existing.count += 1;
    if (existing.count > limit) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - nowMs) / 1000));
      return {
        allowed: false,
        limit,
        remaining: 0,
        retryAfterSec,
      };
    }
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - existing.count),
      retryAfterSec: 0,
    };
  }

  if (existing) {
    memoryWindows.delete(key);
  } else if (memoryWindows.size >= MAX_MEMORY_KEYS) {
    const oldestKey = memoryWindows.keys().next().value;
    if (typeof oldestKey === 'string') {
      memoryWindows.delete(oldestKey);
    }
  }

  memoryWindows.set(key, {
    count: 1,
    resetAtMs: nowMs + windowSeconds * 1000,
  });

  return {
    allowed: true,
    limit,
    remaining: Math.max(0, limit - 1),
    retryAfterSec: 0,
  };
}

export async function checkRateLimit(
  req: Request,
  options: RateLimitOptions,
): Promise<RateLimitResult> {
  const limit = Math.max(1, Math.floor(options.limit));
  const windowSeconds = Math.max(1, Math.floor(options.windowSeconds));
  const ip = extractClientIp(req);
  const nowMs = (options.nowFn ?? Date.now)();

  if (options.upstashUrl && options.upstashToken) {
    const baseUrl = options.upstashUrl.replace(/\/+$/, '');
    const activeFetch = options.fetchFn ?? globalThis.fetch;
    const headers = {
      Authorization: `Bearer ${options.upstashToken}`,
      'Content-Type': 'application/json',
    };
    const nowSec = Math.floor(nowMs / 1000);
    const windowBucket = Math.floor(nowSec / windowSeconds);
    const redisKey = `${options.keyPrefix}:${ip}:${windowBucket}`;

    try {
      const incrRes = await activeFetch(`${baseUrl}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(['INCR', redisKey]),
        signal: createTimeoutSignal(2000),
      });

      if (!incrRes.ok) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'upstash_ratelimit_incr_failed',
            status: incrRes.status,
            keyPrefix: options.keyPrefix,
          }),
        );
        return { allowed: true, limit, remaining: limit, retryAfterSec: 0 };
      }

      const incrJson = (await incrRes.json()) as { result?: unknown };
      const count = typeof incrJson.result === 'number' ? incrJson.result : Number(incrJson.result);
      if (!Number.isFinite(count) || count < 1) {
        console.error(
          JSON.stringify({
            level: 'error',
            event: 'upstash_ratelimit_invalid_result',
            keyPrefix: options.keyPrefix,
          }),
        );
        return { allowed: true, limit, remaining: limit, retryAfterSec: 0 };
      }

      if (count === 1) {
        try {
          const expireRes = await activeFetch(`${baseUrl}`, {
            method: 'POST',
            headers,
            body: JSON.stringify(['EXPIRE', redisKey, String(windowSeconds)]),
            signal: createTimeoutSignal(2000),
          });
          if (!expireRes.ok) {
            console.error(
              JSON.stringify({
                level: 'error',
                event: 'upstash_ratelimit_expire_failed',
                status: expireRes.status,
                keyPrefix: options.keyPrefix,
              }),
            );
          }
        } catch (err: unknown) {
          console.error(
            JSON.stringify({
              level: 'error',
              event: 'upstash_ratelimit_expire_error',
              keyPrefix: options.keyPrefix,
              error: err instanceof Error ? err.message : 'Unknown error',
            }),
          );
        }
      }

      if (count > limit) {
        const retryAfterSec = Math.max(1, (windowBucket + 1) * windowSeconds - nowSec);
        return {
          allowed: false,
          limit,
          remaining: 0,
          retryAfterSec,
        };
      }

      return {
        allowed: true,
        limit,
        remaining: Math.max(0, limit - count),
        retryAfterSec: 0,
      };
    } catch (err: unknown) {
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'upstash_ratelimit_error',
          keyPrefix: options.keyPrefix,
          error: err instanceof Error ? err.message : 'Unknown rate-limit error',
        }),
      );
      return { allowed: true, limit, remaining: limit, retryAfterSec: 0 };
    }
  }

  return checkMemoryRateLimit(`${options.keyPrefix}:${ip}`, limit, windowSeconds, nowMs);
}
