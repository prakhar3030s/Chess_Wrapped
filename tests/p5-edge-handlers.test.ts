import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { handleAvatarProxyRequest, validateAvatarTargetUrl } from '../src/edge/avatarHandler.js';
import {
  buildEdgeWrappedCacheKey,
  CHESS_WRAPPED_USER_AGENT,
  createCloudflareKvStore,
  createMemoryCacheStore,
  createUpstashCacheStore,
  EDGE_CACHE_VERSION,
  type CloudflareKvNamespaceLike,
  type EdgeCachedWrappedPayload,
} from '../src/edge/cacheStore.js';
import {
  buildOgCardModel,
  escapeXml,
  renderOgCardPng,
  renderOgCardSvg,
} from '../src/edge/ogCard.js';
import { handleOgEdgeRequest } from '../src/edge/ogHandler.js';
import { formatSseEvent, handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';
import { THEMES } from '../src/themes/tokens.js';
import { buildAvatarProxyUrl, buildOgImageUrl, parseSseChunk } from '../src/utils/edgeClient.js';
import { CHESS_WRAPPED_USER_AGENT as SITE_USER_AGENT } from '../src/config/site.js';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot.js';

function makeChessComMockResponse(endTimeSec: number, user = 'alice') {
  return {
    games: [
      {
        url: 'https://www.chess.com/game/live/1001',
        end_time: endTimeSec,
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

function makeLichessNdjsonLine(createdAtMs: number, user = 'alice_li') {
  return JSON.stringify({
    id: 'li1001',
    rated: true,
    variant: 'standard',
    speed: 'blitz',
    createdAt: createdAtMs,
    lastMoveAt: createdAtMs + 120_000,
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

describe('Phase 5.1 Edge Cache Store', () => {
  it('normalizes cache keys and enforces TTL & maxEntries eviction in memory store', async () => {
    const keyA = buildEdgeWrappedCacheKey({
      chessCom: '@Hikaru',
      lichess: ' GMHikaru ',
      year: 2026,
      timeZone: 'Asia/Kolkata',
    });
    const keyB = buildEdgeWrappedCacheKey({
      chessCom: 'hikaru',
      lichess: 'gmhikaru',
      year: 2026,
      timeZone: 'Asia/Kolkata',
    });
    expect(keyA).toBe(keyB);

    let now = 1_000_000;
    const store = createMemoryCacheStore({ maxEntries: 1, nowFn: () => now });
    const sampleStats = LEGENDS_SNAPSHOT.legends[0].stats;
    const payload: EdgeCachedWrappedPayload = {
      version: EDGE_CACHE_VERSION,
      savedAt: now,
      cacheKey: keyA,
      stats: sampleStats,
      opponents: [],
    };

    await store.set(keyA, payload, 10);
    expect(await store.get(keyA)).not.toBeNull();

    // Evicts oldest when exceeding maxEntries=1
    await store.set('other-key', { ...payload, cacheKey: 'other-key' }, 10);
    expect(await store.get(keyA)).toBeNull();
    expect(await store.get('other-key')).not.toBeNull();

    // Expires after TTL
    now += 11_000;
    expect(await store.get('other-key')).toBeNull();
  });

  it('supports Upstash REST and Cloudflare KV adapters', async () => {
    const sampleStats = LEGENDS_SNAPSHOT.legends[0].stats;
    const payload: EdgeCachedWrappedPayload = {
      version: EDGE_CACHE_VERSION,
      savedAt: Date.now(),
      cacheKey: 'k1',
      stats: sampleStats,
      opponents: [],
    };

    const upstashFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === 'POST') {
        return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
      }
      expect(url).toContain('/get/k1');
      return new Response(JSON.stringify({ result: JSON.stringify(payload) }), { status: 200 });
    });

    const upstash = createUpstashCacheStore(
      'https://example.upstash.io/',
      'secret',
      upstashFetch as typeof fetch,
    );
    await upstash.set('k1', payload, 3600);
    const gotUpstash = await upstash.get('k1');
    expect(gotUpstash?.stats.displayName).toBe(sampleStats.displayName);

    const kvData = new Map<string, string>();
    const kv: CloudflareKvNamespaceLike = {
      get: async (k) => kvData.get(k) ?? null,
      put: async (k, v) => {
        kvData.set(k, v);
      },
    };
    const cfStore = createCloudflareKvStore(kv);
    await cfStore.set('k2', { ...payload, cacheKey: 'k2' }, 120);
    expect((await cfStore.get('k2'))?.cacheKey).toBe('k2');
  });

  it('re-exports config CHESS_WRAPPED_USER_AGENT and compacts payload stats & opponents on Edge store writes', async () => {
    expect(CHESS_WRAPPED_USER_AGENT).toBe(SITE_USER_AGENT);

    const sampleStats = LEGENDS_SNAPSHOT.legends[0].stats;
    expect(sampleStats.platformSpeedStats['chesscom:blitz']?.history.length).toBeGreaterThan(0);

    const oversizedOpponents = Array.from({ length: 550 }, (_, i) => ({
      oppName: `EdgeOpp_${i}`,
      oppLower: `edgeopp_${i}`,
      platform: 'chesscom' as const,
      games: i + 1,
      wins: 1,
      draws: 0,
      losses: 0,
      scorePct: 100,
      bySpeed: {
        bullet: { w: 0, d: 0, l: 0 },
        blitz: { w: 1, d: 0, l: 0 },
        rapid: { w: 0, d: 0, l: 0 },
        daily: { w: 0, d: 0, l: 0 },
      },
      lastTimestamp: 1_700_000_000_000 + i,
    }));

    const payload: EdgeCachedWrappedPayload = {
      version: EDGE_CACHE_VERSION,
      savedAt: 1_700_000_000_000,
      cacheKey: 'compact-edge-key',
      stats: sampleStats,
      opponents: oversizedOpponents,
    };

    const memStore = createMemoryCacheStore();
    await memStore.set('compact-edge-key', payload, 60);
    const memGot = await memStore.get('compact-edge-key');
    expect(memGot).not.toBeNull();
    expect(memGot!.opponents).toHaveLength(500);
    expect(memGot!.stats.platformSpeedStats['chesscom:blitz']?.history).toEqual([]);
    expect(memGot!.stats.platformSpeedStats['chesscom:blitz']?.peakRating).toBe(
      sampleStats.platformSpeedStats['chesscom:blitz']?.peakRating,
    );

    let serializedSetPayload = '';
    const upstashFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const cmd = JSON.parse(String(init?.body)) as string[];
      serializedSetPayload = cmd[2] ?? '';
      return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
    });
    const upstash = createUpstashCacheStore(
      'https://example.upstash.io',
      'tok',
      upstashFetch as typeof fetch,
    );
    await upstash.set('compact-edge-key', payload, 60);
    const parsedStored = JSON.parse(serializedSetPayload) as EdgeCachedWrappedPayload;
    expect(parsedStored.opponents).toHaveLength(500);
    expect(parsedStored.stats.platformSpeedStats['chesscom:blitz']?.history).toEqual([]);

    // Rejects shallow/corrupted cached stats payload in Upstash GET
    const badStatsFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            result: JSON.stringify({
              version: EDGE_CACHE_VERSION,
              savedAt: Date.now(),
              cacheKey: 'bad-stats',
              stats: { year: 2026 },
              opponents: [],
            }),
          }),
          { status: 200 },
        ),
    );
    const upstashBad = createUpstashCacheStore(
      'https://example.upstash.io',
      'tok',
      badStatsFetch as typeof fetch,
    );
    expect(await upstashBad.get('bad-stats')).toBeNull();
  });
});

describe('Phase 5.1 /api/wrapped Edge Handler', () => {
  it('validates HTTP method, handles, and season year', async () => {
    const postRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=hikaru', { method: 'POST' }),
    );
    expect(postRes.status).toBe(405);

    const missingRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?y=2026'),
    );
    expect(missingRes.status).toBe(400);

    const badYearRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=hikaru&y=2019'),
    );
    expect(badYearRes.status).toBe(400);
  });

  it('attaches descriptive User-Agent header, caches summary JSON for 24h, and streams SSE', async () => {
    const seenUserAgents: string[] = [];
    const endTimeSec = Math.floor(Date.UTC(2026, 4, 10, 14, 5, 0) / 1000);
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const ua = headers.get('User-Agent');
      if (ua) seenUserAgents.push(ua);

      if (url.endsWith('/pub/player/alice')) {
        return new Response(
          JSON.stringify({ username: 'alice', avatar: 'https://images.chesscomfiles.com/a.png' }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }
      if (url.endsWith('/games/archives')) {
        return new Response(
          JSON.stringify({ archives: ['https://api.chess.com/pub/player/alice/games/2026/05'] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/games/2026/05')) {
        return new Response(JSON.stringify(makeChessComMockResponse(endTimeSec, 'alice')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const cache = createMemoryCacheStore();
    const res1 = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=alice&y=2026&tz=UTC&stream=0'),
      { cache, fetchFn: mockFetch as typeof fetch },
    );
    expect(res1.status).toBe(200);
    expect(res1.headers.get('X-Chess-Wrapped-Cache')).toBe('MISS');
    expect(res1.headers.get('Cache-Control')).toContain('s-maxage=86400');
    const body1 = (await res1.json()) as { cached: boolean; stats: { totalGames: number } };
    expect(body1.cached).toBe(false);
    expect(body1.stats.totalGames).toBe(1);
    expect(seenUserAgents.length).toBeGreaterThanOrEqual(3);
    expect(seenUserAgents.every((ua) => ua === CHESS_WRAPPED_USER_AGENT)).toBe(true);

    // Second request hits cache without calling upstream fetch again
    const callsBeforeHit = mockFetch.mock.calls.length;
    const res2 = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=alice&y=2026&tz=UTC&stream=0'),
      { cache, fetchFn: mockFetch as typeof fetch },
    );
    expect(res2.status).toBe(200);
    expect(res2.headers.get('X-Chess-Wrapped-Cache')).toBe('HIT');
    expect(mockFetch.mock.calls.length).toBe(callsBeforeHit);

    // SSE stream from cache emits progress + result events
    const sseRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=alice&y=2026&tz=UTC&stream=1'),
      { cache, fetchFn: mockFetch as typeof fetch },
    );
    expect(sseRes.headers.get('Content-Type')).toContain('text/event-stream');
    const sseText = await sseRes.text();
    const events = parseSseChunk(sseText);
    expect(events.some((e) => e.event === 'progress')).toBe(true);
    const resultEvent = events.find((e) => e.event === 'result');
    expect(resultEvent).toBeDefined();
    expect((resultEvent?.data as { cached: boolean }).cached).toBe(true);

    expect(formatSseEvent('ping', { ok: 1 })).toContain('event: ping');
  });

  it('returns partial result with warnings when Chess.com fails but Lichess succeeds', async () => {
    const createdAtMs = Date.UTC(2026, 6, 4, 10, 0, 0);
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.chess.com')) {
        return new Response('Service Unavailable', { status: 503 });
      }
      if (url.includes('lichess.org/api/user/')) {
        return new Response(JSON.stringify({ id: 'alice_li', username: 'alice_li' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('lichess.org/api/games/user/')) {
        return new Response(`${makeLichessNdjsonLine(createdAtMs, 'alice_li')}\n`, {
          status: 200,
          headers: { 'Content-Type': 'application/x-ndjson' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const cache = createMemoryCacheStore();
    const res = await handleWrappedEdgeRequest(
      new Request(
        'https://chesswrapped.com/api/wrapped?cc=alice&li=alice_li&y=2026&tz=UTC&stream=0',
      ),
      { cache, fetchFn: mockFetch as typeof fetch },
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      stats: { totalGames: number; lichessGames: number };
      warnings?: string[];
    };
    expect(data.stats.totalGames).toBe(1);
    expect(data.stats.lichessGames).toBe(1);
    expect(data.warnings?.length).toBe(1);
    expect(data.warnings?.[0]).toContain('Chess.com unavailable');

    // Partial result must NOT poison the 24h cache
    const key = buildEdgeWrappedCacheKey({
      chessCom: 'alice',
      lichess: 'alice_li',
      year: 2026,
      timeZone: 'UTC',
    });
    expect(await cache.get(key)).toBeNull();
  });

  it('omits Connection: keep-alive on SSE and sanitizes JSON/SSE errors without leaking err.message', async () => {
    const secretLeakMsg = 'ECONNREFUSED 10.0.0.9:6379 secret-internal-token';
    const failFetch = vi.fn(async () => {
      throw new Error(secretLeakMsg);
    });

    const jsonErrRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=alice&y=2026&tz=UTC&stream=0'),
      { fetchFn: failFetch as typeof fetch, rateLimit: false },
    );
    expect(jsonErrRes.status).toBe(502);
    const jsonErrText = await jsonErrRes.text();
    expect(jsonErrText).not.toContain(secretLeakMsg);
    const jsonErrBody = JSON.parse(jsonErrText) as {
      status: number;
      code: string;
      error: string;
    };
    expect(jsonErrBody.status).toBe(502);
    expect(jsonErrBody.code).toBe('API_ERROR');
    expect(typeof jsonErrBody.error).toBe('string');

    const sseErrRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=alice&y=2026&tz=UTC&stream=1'),
      { fetchFn: failFetch as typeof fetch, rateLimit: false },
    );
    expect(sseErrRes.status).toBe(200);
    expect(sseErrRes.headers.get('Connection')).toBeNull();
    const sseText = await sseErrRes.text();
    expect(sseText).not.toContain(secretLeakMsg);
    const sseEvents = parseSseChunk(sseText);
    const errEvent = sseEvents.find((e) => e.event === 'error');
    expect(errEvent).toBeDefined();
    expect(errEvent?.data).toMatchObject({
      status: 502,
      code: 'API_ERROR',
    });
    expect(typeof (errEvent?.data as { error?: unknown }).error).toBe('string');
  });
});

describe('Phase 5.1 /api/avatar Proxy Handler', () => {
  it('enforces strict HTTPS + host allowlist against SSRF', () => {
    expect(validateAvatarTargetUrl(null).ok).toBe(false);
    expect(validateAvatarTargetUrl('http://images.chesscomfiles.com/a.png').ok).toBe(false);
    const evilResult = validateAvatarTargetUrl('https://evil.example.com/a.png');
    expect(evilResult.ok).toBe(false);
    if (!evilResult.ok) {
      expect(evilResult.error).not.toContain('evil.example.com');
    }
    const loopbackResult = validateAvatarTargetUrl('https://127.0.0.1/secret');
    expect(loopbackResult.ok).toBe(false);
    if (!loopbackResult.ok) {
      expect(loopbackResult.error).not.toContain('127.0.0.1');
    }
    expect(
      validateAvatarTargetUrl('https://images.chesscomfiles.com/uploads/v1/user/123.png').ok,
    ).toBe(true);
    expect(validateAvatarTargetUrl('https://lichess1.org/assets/avatar.png').ok).toBe(true);
  });

  it('proxies allowed images with tightened CORS headers and rejects non-image content types', async () => {
    const untrustedPreflight = await handleAvatarProxyRequest(
      new Request('https://chesswrapped.com/api/avatar', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
    );
    expect(untrustedPreflight.status).toBe(204);
    expect(untrustedPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(untrustedPreflight.headers.get('Vary')).toBe('Origin');

    const preflight = await handleAvatarProxyRequest(
      new Request('https://chesswrapped.com/api/avatar', {
        method: 'OPTIONS',
        headers: { Origin: 'https://chesswrapped.com' },
      }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('https://chesswrapped.com');
    expect(preflight.headers.get('Vary')).toBe('Origin');

    const imgBytes = new Uint8Array([137, 80, 78, 71]);
    const okFetch = vi.fn(
      async () =>
        new Response(imgBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
    );

    const okRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
        { headers: { Origin: 'https://chesswrapped.com' } },
      ),
      { fetchFn: okFetch as typeof fetch, rateLimit: false },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('Access-Control-Allow-Origin')).toBe('https://chesswrapped.com');
    expect(okRes.headers.get('Vary')).toBe('Origin');
    expect(okRes.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
    expect(okRes.headers.get('Cache-Control')).toContain('max-age=86400');
    expect(okRes.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const htmlFetch = vi.fn(
      async () =>
        new Response('<html>oops</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        }),
    );
    const badRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
        { headers: { Origin: 'https://chesswrapped.com' } },
      ),
      { fetchFn: htmlFetch as typeof fetch, rateLimit: false },
    );
    expect(badRes.status).toBe(502);
  });
});

function readPngDimensions(bytes: Uint8Array): { width: number; height: number } {
  expect(Array.from(bytes.subarray(0, 8))).toEqual([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ]);
  const ihdrType = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  expect(ihdrType).toBe('IHDR');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

describe('Phase 5.1 /api/og Dynamic Raster Card & Client URL Helpers', () => {
  it('renders escaped 1200x630 SVGs and raster 1200x630 PNGs across themes and endpoints', async () => {
    expect(escapeXml(`<script>&"'</script>`)).toBe(
      '&lt;script&gt;&amp;&quot;&apos;&lt;/script&gt;',
    );

    const baseStats = LEGENDS_SNAPSHOT.legends[0].stats;
    for (const themeId of Object.keys(THEMES) as Array<keyof typeof THEMES>) {
      const model = buildOgCardModel({
        stats: { ...baseStats, displayName: '<Hacker & King>' },
        themeId,
        year: 2026,
      });
      expect(model.theme.bg).toBe(THEMES[themeId].bg);
      const svg = renderOgCardSvg({
        stats: { ...baseStats, displayName: '<Hacker & King>' },
        themeId,
        year: 2026,
      });
      expect(svg).toContain('width="1200" height="630"');
      expect(svg).toContain('&lt;HACKER &amp; KING&gt;');
      expect(svg).not.toContain('<Hacker');
    }

    const directPng = await renderOgCardPng({
      stats: baseStats,
      themeId: 'neon',
      year: 2026,
    });
    expect(readPngDimensions(directPng)).toEqual({ width: 1200, height: 630 });

    const legendRes = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?cc=Hikaru&y=2026&theme=editorial'),
      { rateLimit: false },
    );
    expect(legendRes.status).toBe(200);
    expect(legendRes.headers.get('Content-Type')).toBe('image/png');
    expect(legendRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(legendRes.headers.get('X-Chess-Wrapped-OG')).toBe('PLAYER');
    expect(legendRes.headers.get('X-Chess-Wrapped-OG-Fallback')).toBe('0');
    const legendPng = new Uint8Array(await legendRes.arrayBuffer());
    expect(readPngDimensions(legendPng)).toEqual({ width: 1200, height: 630 });

    const defaultRes = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?theme=midnight'),
      { rateLimit: false },
    );
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get('Content-Type')).toBe('image/png');
    expect(defaultRes.headers.get('X-Chess-Wrapped-OG')).toBe('DEFAULT');
    expect(defaultRes.headers.get('X-Chess-Wrapped-OG-Fallback')).toBe('0');
    const defaultPng = new Uint8Array(await defaultRes.arrayBuffer());
    expect(readPngDimensions(defaultPng)).toEqual({ width: 1200, height: 630 });

    const badCcRes = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?cc=../bad&y=2026'),
      { rateLimit: false },
    );
    expect(badCcRes.status).toBe(400);

    const badLiRes = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?li=bad$handle&y=2026'),
      { rateLimit: false },
    );
    expect(badLiRes.status).toBe(400);

    const staticOgBytes = new Uint8Array(
      fs.readFileSync(path.resolve(process.cwd(), 'public', 'og-default.png')),
    );
    expect(readPngDimensions(staticOgBytes)).toEqual({ width: 1200, height: 630 });

    const ogModulePath = '../api/og.js';
    const ogMod = (await import(/* @vite-ignore */ ogModulePath)) as {
      default: { fetch: (req: Request) => Promise<Response> };
    };
    expect(typeof ogMod.default).toBe('object');
    expect(typeof ogMod.default.fetch).toBe('function');
    const apiRes = await ogMod.default.fetch(
      new Request('https://chesswrapped.com/api/og?cc=Hikaru&y=2026&theme=neon', {
        headers: { 'x-forwarded-for': '203.0.113.201' },
      }),
    );
    expect(apiRes.status).toBe(200);
    expect(apiRes.headers.get('Content-Type')).toBe('image/png');
    const apiPng = new Uint8Array(await apiRes.arrayBuffer());
    expect(readPngDimensions(apiPng)).toEqual({ width: 1200, height: 630 });

    expect(buildAvatarProxyUrl('https://images.chesscomfiles.com/a.png', 'https://cw.app/')).toBe(
      'https://cw.app/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
    );
    expect(buildOgImageUrl({ cc: '@Hikaru', y: 2026, theme: 'felt' })).toBe(
      '/api/og?cc=Hikaru&y=2026&theme=felt',
    );
  });

  it('enforces per-IP rate limit of 60 req/60s returning 429 + Retry-After on /api/og', async () => {
    const now = 1_700_000_000_000;
    const rlIp = '198.51.100.222';
    for (let i = 0; i < 60; i++) {
      const res = await handleOgEdgeRequest(
        new Request('https://chesswrapped.com/api/og?cc=../bad', {
          headers: { 'x-forwarded-for': rlIp },
        }),
        { nowFn: () => now },
      );
      expect(res.status).toBe(400);
    }
    const blockedOg = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?cc=Hikaru', {
        headers: { 'x-forwarded-for': rlIp },
      }),
      { nowFn: () => now },
    );
    expect(blockedOg.status).toBe(429);
    expect(Number(blockedOg.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
  });
});
