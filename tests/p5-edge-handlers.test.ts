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
import { escapeXml, renderOgCardSvg } from '../src/edge/ogCard.js';
import { handleOgEdgeRequest } from '../src/edge/ogHandler.js';
import { formatSseEvent, handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';
import { THEMES } from '../src/themes/tokens.js';
import { buildAvatarProxyUrl, buildOgImageUrl, parseSseChunk } from '../src/utils/edgeClient.js';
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
});

describe('Phase 5.1 /api/avatar Proxy Handler', () => {
  it('enforces strict HTTPS + host allowlist against SSRF', () => {
    expect(validateAvatarTargetUrl(null).ok).toBe(false);
    expect(validateAvatarTargetUrl('http://images.chesscomfiles.com/a.png').ok).toBe(false);
    expect(validateAvatarTargetUrl('https://evil.example.com/a.png').ok).toBe(false);
    expect(validateAvatarTargetUrl('https://127.0.0.1/secret').ok).toBe(false);
    expect(
      validateAvatarTargetUrl('https://images.chesscomfiles.com/uploads/v1/user/123.png').ok,
    ).toBe(true);
    expect(validateAvatarTargetUrl('https://lichess1.org/assets/avatar.png').ok).toBe(true);
  });

  it('proxies allowed images with CORS headers and rejects non-image content types', async () => {
    const preflight = await handleAvatarProxyRequest(
      new Request('https://chesswrapped.com/api/avatar', { method: 'OPTIONS' }),
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('*');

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
      ),
      { fetchFn: okFetch as typeof fetch },
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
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
      ),
      { fetchFn: htmlFetch as typeof fetch },
    );
    expect(badRes.status).toBe(502);
  });
});

describe('Phase 5.1 /api/og Dynamic Card & Client URL Helpers', () => {
  it('renders escaped 1200x630 SVGs across all 4 themes and serves cache/legend/default cards', async () => {
    expect(escapeXml(`<script>&"'</script>`)).toBe(
      '&lt;script&gt;&amp;&quot;&apos;&lt;/script&gt;',
    );

    const baseStats = LEGENDS_SNAPSHOT.legends[0].stats;
    for (const themeId of Object.keys(THEMES) as Array<keyof typeof THEMES>) {
      const svg = renderOgCardSvg({
        stats: { ...baseStats, displayName: '<Hacker & King>' },
        themeId,
        year: 2026,
      });
      expect(svg).toContain('width="1200" height="630"');
      expect(svg).toContain('&lt;HACKER &amp; KING&gt;');
      expect(svg).not.toContain('<Hacker');
    }

    const legendRes = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?cc=Hikaru&y=2026&theme=editorial'),
    );
    expect(legendRes.status).toBe(200);
    expect(legendRes.headers.get('Content-Type')).toContain('image/svg+xml');
    expect(legendRes.headers.get('X-Chess-Wrapped-OG')).toBe('PLAYER');

    const defaultRes = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?theme=midnight'),
    );
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get('X-Chess-Wrapped-OG')).toBe('DEFAULT');
    expect(await defaultRes.text()).toContain('64 SQUARES.');

    expect(buildAvatarProxyUrl('https://images.chesscomfiles.com/a.png', 'https://cw.app/')).toBe(
      'https://cw.app/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
    );
    expect(buildOgImageUrl({ cc: '@Hikaru', y: 2026, theme: 'felt' })).toBe(
      '/api/og?cc=Hikaru&y=2026&theme=felt',
    );
  });
});
