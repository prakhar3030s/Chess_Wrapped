import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MAX_GAMES } from '../src/config/constants.js';
import { compactStatsForCache } from '../src/data/cacheCompaction.js';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot.js';
import {
  createUpstashCacheStore,
  EDGE_CACHE_VERSION,
  type EdgeCachedWrappedPayload,
} from '../src/edge/cacheStore.js';
import { checkRateLimit, extractClientIp, rateLimitResponse } from '../src/edge/rateLimit.js';
import { handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';
import { fetchWithRetry } from '../src/utils/retry.js';

function makePayload(cacheKey = 'k-test'): EdgeCachedWrappedPayload {
  return {
    version: EDGE_CACHE_VERSION,
    savedAt: 1_770_000_000_000,
    cacheKey,
    stats: LEGENDS_SNAPSHOT.legends[0].stats,
    opponents: [],
  };
}

function makeChessComGamePayload(user: string) {
  return {
    games: [
      {
        url: `https://www.chess.com/game/live/${user}-1`,
        end_time: Math.floor(Date.UTC(2026, 4, 10, 14, 5, 0) / 1000),
        rated: true,
        time_class: 'blitz',
        rules: 'chess',
        eco: 'https://www.chess.com/openings/Sicilian-Defense',
        white: { username: user, rating: 1520, result: 'win' },
        black: { username: 'bob', rating: 1500, result: 'checkmated' },
        pgn: '[Event "Live"]\n[UTCDate "2026.05.10"]\n[UTCTime "14:00:00"]\n[TimeControl "180+0"]\n[Opening "Sicilian Defense"]\n\n1. e4 {[%clk 0:02:59]} 1... c5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:57]} 2... d6 {[%clk 0:02:56]} 1-0',
      },
    ],
  };
}

function makeLichessNdjson(user: string) {
  return JSON.stringify({
    id: `li-${user}`,
    rated: true,
    variant: 'standard',
    speed: 'blitz',
    createdAt: Date.UTC(2026, 4, 11, 10, 0, 0),
    lastMoveAt: Date.UTC(2026, 4, 11, 10, 2, 0),
    status: 'mate',
    winner: 'white',
    players: {
      white: { user: { id: user.toLowerCase(), name: user }, rating: 1710 },
      black: { user: { id: 'opp_li', name: 'opp_li' }, rating: 1690 },
    },
    opening: { eco: 'B12', name: 'Caro-Kann Defense' },
    moves: 'e4 c6 d4 d5 e5 Bf5',
    clocks: [18000, 18000, 17800, 17600, 17400, 17200],
    clock: { initial: 180, increment: 0 },
  });
}

describe('P0-M2 Upstash Redis Wire Format & Error Logging', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends Upstash REST command array ["SET", key, serialized, "EX", ttl] to baseUrl', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
    });

    const store = createUpstashCacheStore(
      'https://redis.example.upstash.io///',
      'token-123',
      mockFetch as typeof fetch,
    );
    const payload = makePayload('cw:edge:v1:2026|cc=hikaru');
    await store.set('cw:edge:v1:2026|cc=hikaru', payload, 3600);

    expect(capturedUrl).toBe('https://redis.example.upstash.io');
    expect(capturedInit?.method).toBe('POST');
    const headers = new Headers(capturedInit?.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-123');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(capturedInit?.signal).toBeDefined();

    const expectedPayload: EdgeCachedWrappedPayload = {
      ...payload,
      stats: compactStatsForCache(payload.stats),
    };
    const parsedBody = JSON.parse(String(capturedInit?.body)) as string[];
    expect(parsedBody).toEqual([
      'SET',
      'cw:edge:v1:2026|cc=hikaru',
      JSON.stringify(expectedPayload),
      'EX',
      '3600',
    ]);
  });

  it('logs structured error JSON without crashing when Upstash returns !res.ok or throws', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const failStatusFetch = vi.fn(async () => new Response('ERR unauthorized', { status: 401 }));
    const store401 = createUpstashCacheStore(
      'https://redis.example.upstash.io',
      'bad-token',
      failStatusFetch as typeof fetch,
    );
    await expect(store401.set('k-401', makePayload('k-401'), 60)).resolves.toBeUndefined();

    const throwingFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const storeThrow = createUpstashCacheStore(
      'https://redis.example.upstash.io',
      'token',
      throwingFetch as typeof fetch,
    );
    await expect(storeThrow.set('k-err', makePayload('k-err'), 60)).resolves.toBeUndefined();

    expect(errSpy).toHaveBeenCalledTimes(2);
    const log1 = JSON.parse(String(errSpy.mock.calls[0][0])) as Record<string, unknown>;
    const log2 = JSON.parse(String(errSpy.mock.calls[1][0])) as Record<string, unknown>;
    expect(log1).toMatchObject({
      level: 'error',
      event: 'upstash_cache_set_failed',
      status: 401,
      key: 'k-401',
    });
    expect(log2).toMatchObject({
      level: 'error',
      event: 'upstash_cache_set_error',
      key: 'k-err',
      error: 'ECONNREFUSED',
    });
  });
});

describe('P0-M2 Concurrency-Safe Fetch Threading & Handle Validation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never mutates globalThis.fetch across concurrent interleaved wrapped requests', async () => {
    const sentinelFetch = vi.fn(async () => {
      throw new Error('globalThis.fetch sentinel must not be called');
    }) as unknown as typeof fetch;
    vi.stubGlobal('fetch', sentinelFetch);

    let releaseAlice!: () => void;
    const aliceGate = new Promise<void>((resolve) => {
      releaseAlice = resolve;
    });

    const aliceFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(globalThis.fetch).toBe(sentinelFetch);
      const url = String(input);
      if (url.endsWith('/pub/player/alice')) {
        await aliceGate;
        return new Response(JSON.stringify({ username: 'alice' }), { status: 200 });
      }
      if (url.endsWith('/games/archives')) {
        return new Response(
          JSON.stringify({ archives: ['https://api.chess.com/pub/player/alice/games/2026/05'] }),
          { status: 200 },
        );
      }
      if (url.endsWith('/games/2026/05')) {
        return new Response(JSON.stringify(makeChessComGamePayload('alice')), { status: 200 });
      }
      if (url.includes('lichess.org/api/user/alice_li')) {
        return new Response(JSON.stringify({ id: 'alice_li', username: 'alice_li' }), {
          status: 200,
        });
      }
      if (url.includes('lichess.org/api/games/user/alice_li')) {
        return new Response(`${makeLichessNdjson('alice_li')}\n`, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const bobFetch = vi.fn(async (input: RequestInfo | URL) => {
      expect(globalThis.fetch).toBe(sentinelFetch);
      const url = String(input);
      if (url.endsWith('/pub/player/bob')) {
        return new Response(JSON.stringify({ username: 'bob' }), { status: 200 });
      }
      if (url.endsWith('/games/archives')) {
        return new Response(
          JSON.stringify({ archives: ['https://api.chess.com/pub/player/bob/games/2026/05'] }),
          { status: 200 },
        );
      }
      if (url.endsWith('/games/2026/05')) {
        return new Response(JSON.stringify(makeChessComGamePayload('bob')), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const alicePromise = handleWrappedEdgeRequest(
      new Request(
        'https://chesswrapped.com/api/wrapped?cc=alice&li=alice_li&y=2026&tz=UTC&stream=0',
        { headers: { 'x-forwarded-for': '198.51.100.1' } },
      ),
      { fetchFn: aliceFetch as typeof fetch, rateLimit: false },
    );

    const bobRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=bob&y=2026&tz=UTC&stream=0', {
        headers: { 'x-forwarded-for': '198.51.100.2' },
      }),
      { fetchFn: bobFetch as typeof fetch, rateLimit: false },
    );

    expect(globalThis.fetch).toBe(sentinelFetch);
    expect(bobRes.status).toBe(200);
    const bobData = (await bobRes.json()) as { stats: { chessComHandle: string } };
    expect(bobData.stats.chessComHandle).toBe('bob');

    releaseAlice();
    const aliceRes = await alicePromise;
    expect(globalThis.fetch).toBe(sentinelFetch);
    expect(aliceRes.status).toBe(200);
    const aliceData = (await aliceRes.json()) as {
      stats: { chessComHandle: string; lichessHandle: string; totalGames: number };
    };
    expect(aliceData.stats.chessComHandle).toBe('alice');
    expect(aliceData.stats.lichessHandle).toBe('alice_li');
    expect(aliceData.stats.totalGames).toBe(2);
    expect(sentinelFetch).not.toHaveBeenCalled();
  });

  it('resolves fetchWithRetry fetchFn lazily or via opts.fetchFn', async () => {
    const injectedFetch = vi.fn(async () => new Response('ok-injected', { status: 200 }));
    const res1 = await fetchWithRetry('https://example.test/a', undefined, {
      fetchFn: injectedFetch as typeof fetch,
      timeoutMs: 5000,
    });
    expect(await res1.text()).toBe('ok-injected');

    const stubbedGlobal = vi.fn(async () => new Response('ok-global', { status: 200 }));
    vi.stubGlobal('fetch', stubbedGlobal);
    const res2 = await fetchWithRetry('https://example.test/b');
    expect(await res2.text()).toBe('ok-global');
  });

  it('rejects invalid ?cc= and ?li= handles with HTTP 400', async () => {
    const invalidHandles = ['../evil', 'user name', 'a'.repeat(31), 'bad$char', '@@'];
    for (const handle of invalidHandles) {
      const ccRes = await handleWrappedEdgeRequest(
        new Request(`https://chesswrapped.com/api/wrapped?cc=${encodeURIComponent(handle)}&y=2026`),
        { rateLimit: false },
      );
      expect(ccRes.status).toBe(400);

      const liRes = await handleWrappedEdgeRequest(
        new Request(`https://chesswrapped.com/api/wrapped?li=${encodeURIComponent(handle)}&y=2026`),
        { rateLimit: false },
      );
      expect(liRes.status).toBe(400);
    }
  });

  it('propagates stats.truncationLimit when a platform result is truncated', async () => {
    const endTimeSec = Math.floor(Date.UTC(2026, 4, 10, 14, 5, 0) / 1000);
    const rawGames = Array.from({ length: DEFAULT_MAX_GAMES + 5 }, (_, i) => ({
      url: `https://www.chess.com/game/live/trunc-${i}`,
      end_time: endTimeSec + i,
      rated: true,
      time_class: 'blitz',
      rules: 'chess',
      white: { username: 'grinder', rating: 1520, result: 'win' },
      black: { username: `opp_${i % 20}`, rating: 1500, result: 'resigned' },
      pgn: '1. e4 e5 2. Nf3 Nc6 1-0',
    }));

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/pub/player/grinder')) {
        return new Response(JSON.stringify({ username: 'grinder' }), { status: 200 });
      }
      if (url.endsWith('/games/archives')) {
        return new Response(
          JSON.stringify({
            archives: ['https://api.chess.com/pub/player/grinder/games/2026/05'],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/games/2026/05')) {
        return new Response(JSON.stringify({ games: rawGames }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const res = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=grinder&y=2026&tz=UTC&stream=0'),
      { fetchFn: mockFetch as typeof fetch, rateLimit: false },
    );

    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      stats: { truncated: boolean; truncationLimit?: number; totalGames: number };
    };
    expect(data.stats.totalGames).toBe(DEFAULT_MAX_GAMES);
    expect(data.stats.truncated).toBe(true);
    expect(data.stats.truncationLimit).toBe(DEFAULT_MAX_GAMES);
  });
});

describe('P0-M2 Rate Limiting & Node Serverless Export', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts client IP and enforces 429 + Retry-After in memory and via handleWrappedEdgeRequest', async () => {
    expect(
      extractClientIp(
        new Request('https://chesswrapped.com/api/wrapped', {
          headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' },
        }),
      ),
    ).toBe('203.0.113.5');
    expect(
      extractClientIp(
        new Request('https://chesswrapped.com/api/wrapped', {
          headers: { 'x-real-ip': '203.0.113.9' },
        }),
      ),
    ).toBe('203.0.113.9');
    expect(extractClientIp(new Request('https://chesswrapped.com/api/wrapped'))).toBe('unknown');

    const ip = '198.51.100.77';
    for (let i = 0; i < 20; i++) {
      const res = await handleWrappedEdgeRequest(
        new Request('https://chesswrapped.com/api/wrapped?y=2026', {
          headers: { 'x-forwarded-for': ip },
        }),
      );
      expect(res.status).toBe(400);
    }

    const blocked = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?y=2026', {
        headers: { 'x-forwarded-for': ip },
      }),
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(blocked.headers.get('X-RateLimit-Remaining')).toBe('0');

    const directResp = rateLimitResponse(12);
    expect(directResp.status).toBe(429);
    expect(directResp.headers.get('Retry-After')).toBe('12');
    expect(directResp.headers.get('X-RateLimit-Remaining')).toBe('0');
  });

  it('bounds in-memory rate limit map at maxKeys = 5000 with oldest eviction', async () => {
    const req0 = new Request('https://chesswrapped.com/api/wrapped', {
      headers: { 'x-forwarded-for': '10.10.0.0' },
    });
    const first = await checkRateLimit(req0, {
      keyPrefix: 'rl:evict-test',
      limit: 1,
      windowSeconds: 60,
      nowFn: () => 1_000_000,
    });
    expect(first.allowed).toBe(true);

    // Exhaust 10.10.0.0
    const blocked = await checkRateLimit(req0, {
      keyPrefix: 'rl:evict-test',
      limit: 1,
      windowSeconds: 60,
      nowFn: () => 1_000_000,
    });
    expect(blocked.allowed).toBe(false);

    // Fill 5005 distinct IPs to trigger oldest eviction
    for (let i = 1; i <= 5005; i++) {
      const r = new Request('https://chesswrapped.com/api/wrapped', {
        headers: { 'x-forwarded-for': `10.20.${Math.floor(i / 256)}.${i % 256}` },
      });
      await checkRateLimit(r, {
        keyPrefix: 'rl:evict-test',
        limit: 1,
        windowSeconds: 60,
        nowFn: () => 1_000_000,
      });
    }

    // Oldest entry (10.10.0.0) was evicted so it is allowed again
    const afterEvict = await checkRateLimit(req0, {
      keyPrefix: 'rl:evict-test',
      limit: 1,
      windowSeconds: 60,
      nowFn: () => 1_000_000,
    });
    expect(afterEvict.allowed).toBe(true);
  });

  it('uses Upstash INCR + EXPIRE on first hit and fails open on Upstash error', async () => {
    const commands: string[][] = [];
    let count = 0;
    const upstashFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const cmd = JSON.parse(String(init?.body)) as string[];
      commands.push(cmd);
      if (cmd[0] === 'INCR') {
        count += 1;
        return new Response(JSON.stringify({ result: count }), { status: 200 });
      }
      return new Response(JSON.stringify({ result: 1 }), { status: 200 });
    });

    const req = new Request('https://chesswrapped.com/api/wrapped', {
      headers: { 'x-forwarded-for': '203.0.113.88' },
    });

    const rl1 = await checkRateLimit(req, {
      keyPrefix: 'rl:upstash',
      limit: 2,
      windowSeconds: 60,
      upstashUrl: 'https://redis.example.upstash.io',
      upstashToken: 'tok',
      fetchFn: upstashFetch as typeof fetch,
      nowFn: () => 1_700_000_000_000,
    });
    expect(rl1.allowed).toBe(true);
    expect(rl1.remaining).toBe(1);
    expect(commands[0][0]).toBe('INCR');
    expect(commands[1]).toEqual(['EXPIRE', commands[0][1], '60']);

    const rl2 = await checkRateLimit(req, {
      keyPrefix: 'rl:upstash',
      limit: 2,
      windowSeconds: 60,
      upstashUrl: 'https://redis.example.upstash.io',
      upstashToken: 'tok',
      fetchFn: upstashFetch as typeof fetch,
      nowFn: () => 1_700_000_000_000,
    });
    expect(rl2.allowed).toBe(true);
    expect(rl2.remaining).toBe(0);

    const rl3 = await checkRateLimit(req, {
      keyPrefix: 'rl:upstash',
      limit: 2,
      windowSeconds: 60,
      upstashUrl: 'https://redis.example.upstash.io',
      upstashToken: 'tok',
      fetchFn: upstashFetch as typeof fetch,
      nowFn: () => 1_700_000_000_000,
    });
    expect(rl3.allowed).toBe(false);
    expect(rl3.retryAfterSec).toBeGreaterThan(0);

    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const brokenFetch = vi.fn(async () => new Response('down', { status: 503 }));
    const rlFailOpen = await checkRateLimit(req, {
      keyPrefix: 'rl:upstash',
      limit: 2,
      windowSeconds: 60,
      upstashUrl: 'https://redis.example.upstash.io',
      upstashToken: 'tok',
      fetchFn: brokenFetch as typeof fetch,
    });
    expect(rlFailOpen.allowed).toBe(true);
    expect(errSpy).toHaveBeenCalledTimes(1);
  });

  it('exports Vercel Node Web Standard object { fetch } from api/wrapped.ts', async () => {
    const wrappedModulePath = '../api/wrapped.js';
    const mod = (await import(/* @vite-ignore */ wrappedModulePath)) as {
      default: { fetch: (req: Request) => Promise<Response> };
    };
    const wrappedEndpoint = mod.default;

    expect(typeof wrappedEndpoint).toBe('object');
    expect(typeof wrappedEndpoint.fetch).toBe('function');

    const res = await wrappedEndpoint.fetch(
      new Request('https://chesswrapped.com/api/wrapped?cc=../bad&y=2026', {
        headers: { 'x-forwarded-for': '203.0.113.200' },
      }),
    );
    expect(res.status).toBe(400);
  });
});
