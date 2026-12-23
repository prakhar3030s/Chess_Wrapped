import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import avatarHandler, { config as avatarConfig } from '../api/avatar.js';
import healthHandler from '../api/health.js';
import ogHandler from '../api/og.js';
import wrappedHandler from '../api/wrapped.js';
import { compactOpponentsForCache, compactStatsForCache } from '../src/data/cacheCompaction.js';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot.js';
import {
  createMemoryCacheStore,
  createUpstashCacheStore,
  EDGE_CACHE_VERSION,
  type EdgeCachedWrappedPayload,
} from '../src/edge/cacheStore.js';
import {
  OG_HEIGHT,
  OG_WIDTH,
  PNG_MAGIC_BYTES,
  renderOgCardPngWithMeta,
} from '../src/edge/ogCard.js';
import { handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';
import { computeWrappedStatsWithOpponents } from '../src/engine/forensics.js';
import { verifyAllThemesContrast } from '../src/themes/contrast.js';
import { THEME_ORDER } from '../src/themes/tokens.js';
import type { GameOutcome, NormalizedGame, Platform, TimeClass } from '../src/types/index.js';

const ROOT_DIR = process.cwd();

const SAMPLE_OPENINGS: ReadonlyArray<{ name: string; eco: string; san: string[] }> = [
  {
    name: 'Sicilian Defense',
    eco: 'B20',
    san: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
  },
  {
    name: 'Caro-Kann Defense',
    eco: 'B12',
    san: ['e4', 'c6', 'd4', 'd5', 'e5', 'Bf5', 'Nf3', 'e6', 'Be2', 'c5'],
  },
  {
    name: 'Italian Game',
    eco: 'C50',
    san: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd3', 'd6'],
  },
  {
    name: "Queen's Gambit",
    eco: 'D06',
    san: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O'],
  },
  {
    name: 'French Defense',
    eco: 'C00',
    san: ['e4', 'e6', 'd4', 'd5', 'Nd2', 'Nf6', 'e5', 'Nfd7', 'Bd3', 'c5'],
  },
  {
    name: 'Ruy Lopez',
    eco: 'C60',
    san: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7'],
  },
  {
    name: "King's Gambit",
    eco: 'C30',
    san: ['e4', 'e5', 'f4', 'exf4', 'Nf3', 'g5', 'Bc4', 'Bg7', 'O-O', 'd6'],
  },
  {
    name: 'Vienna Game',
    eco: 'C25',
    san: ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5', 'fxe5', 'Nxe4', 'Nf3', 'Nc6'],
  },
];

function synthesizeRealisticGames(count: number, distinctOpponents: number): NormalizedGame[] {
  const games = new Array<NormalizedGame>(count);
  const yearStartMs = Date.UTC(2026, 0, 1, 0, 30, 0);
  const timeClasses: readonly TimeClass[] = ['blitz', 'bullet', 'rapid', 'blitz', 'daily'];
  const outcomes: readonly GameOutcome[] = ['win', 'loss', 'win', 'draw', 'loss', 'win'];

  for (let i = 0; i < count; i++) {
    const platform: Platform = i % 2 === 0 ? 'chesscom' : 'lichess';
    const timeClass = timeClasses[i % timeClasses.length]!;
    const outcome = outcomes[i % outcomes.length]!;
    const openingSpec = SAMPLE_OPENINGS[i % SAMPLE_OPENINGS.length]!;
    const oppIndex = i % distinctOpponents;
    const oppName = `rival_${String(oppIndex).padStart(4, '0')}`;

    // Spread games deterministically across 330 days of 2026 with day and midnight hours
    const dayOffset = i % 330;
    const hourOffset = (i * 7) % 24;
    const minuteOffset = (i * 13) % 60;
    const timestamp =
      yearStartMs + dayOffset * 86_400_000 + hourOffset * 3_600_000 + minuteOffset * 60_000;
    const durationMs = timeClass === 'daily' ? 3_600_000 : 180_000;

    const myRating = 1550 + ((i * 11) % 350);
    const oppRating = 1500 + ((i * 17) % 450);
    const moves = 18 + (i % 45);
    const isTimeout = (timeClass === 'bullet' || timeClass === 'blitz') && i % 19 === 0;
    const isFlagWin = outcome === 'win' && isTimeout;

    games[i] = {
      id: `${platform}-bench-${i}`,
      platform,
      timestamp,
      startTimestamp: timestamp - durationMs,
      timeClass,
      rated: true,
      variant: platform === 'chesscom' ? 'chess' : 'standard',
      myColor: i % 2 === 0 ? 'white' : 'black',
      myRating,
      oppRating,
      oppName,
      outcome,
      termination: isTimeout ? 'time' : outcome === 'draw' ? 'repetition' : 'checkmate',
      isTimeout,
      isFlagWin,
      moves,
      sanMoves: openingSpec.san,
      opening: openingSpec.name,
      rawOpening: openingSpec.name,
      ecoCode: openingSpec.eco,
      url:
        platform === 'chesscom'
          ? `https://www.chess.com/game/live/${1_000_000 + i}`
          : `https://lichess.org/game${i}`,
      clock:
        timeClass === 'daily'
          ? undefined
          : {
              baseSeconds: timeClass === 'bullet' ? 60 : timeClass === 'blitz' ? 180 : 600,
              incrementSeconds: timeClass === 'rapid' ? 5 : 0,
              myLastClockSec: outcome === 'win' ? (i % 15) + 0.4 : (i % 40) + 1.2,
              oppLastClockSec: isFlagWin ? 0 : (i % 30) + 2,
              minRemainingClockSec: isFlagWin ? 0 : (i % 15) + 0.4,
              openingAvgSecPerMove: 2.1,
              openingMoveSamples: 6,
              endgameAvgSecPerMove: 3.4,
              endgameMoveSamples: 8,
            },
    };
  }

  return games;
}

function assertValidPngDimensions(
  bytes: Uint8Array,
  expectedWidth: number,
  expectedHeight: number,
) {
  expect(bytes.byteLength).toBeGreaterThanOrEqual(33);
  for (let i = 0; i < PNG_MAGIC_BYTES.length; i++) {
    expect(bytes[i]).toBe(PNG_MAGIC_BYTES[i]);
  }
  const chunkType = String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!);
  expect(chunkType).toBe('IHDR');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(view.getUint32(16, false)).toBe(expectedWidth);
  expect(view.getUint32(20, false)).toBe(expectedHeight);
}

describe('P3-M4 10K-Game Benchmark & Cache Compaction Budget', () => {
  it('aggregates 10,000 games across Chess.com & Lichess with 2,000+ opponents under 2000ms and compacts below 200 KB', () => {
    const games = synthesizeRealisticGames(10_000, 2_400);

    const t0 = performance.now();
    const { stats, opponents } = computeWrappedStatsWithOpponents({
      chessComHandle: 'bench_cc',
      lichessHandle: 'bench_li',
      year: 2026,
      timeZone: 'UTC',
      games,
    });
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(2000);
    expect(stats.totalGames).toBe(10_000);
    expect(stats.chessComGames).toBe(5_000);
    expect(stats.lichessGames).toBe(5_000);
    expect(opponents.length).toBeGreaterThanOrEqual(2_000);

    const compactedStats = compactStatsForCache(stats);
    const compactedOpponents = compactOpponentsForCache(opponents);

    const speedBuckets = Object.values(compactedStats.platformSpeedStats);
    expect(speedBuckets.length).toBeGreaterThan(0);
    for (const bucket of speedBuckets) {
      expect(bucket?.history).toEqual([]);
      expect(bucket?.games).toBeGreaterThan(0);
    }

    expect(compactedOpponents.length).toBeLessThanOrEqual(500);
    expect(compactedOpponents.length).toBe(500);

    const cachePayload: EdgeCachedWrappedPayload = {
      version: EDGE_CACHE_VERSION,
      savedAt: Date.now(),
      cacheKey: 'cw:edge:v1:2026|cc=bench_cc|li=bench_li|tz=UTC',
      stats: compactedStats,
      opponents: compactedOpponents,
    };

    const serialized = JSON.stringify(cachePayload);
    const byteLength = Buffer.byteLength(serialized, 'utf8');
    expect(byteLength).toBeLessThan(204_800);
  });
});

describe('P3-M4 Raster /api/og PNG & Static Fallback Verification', () => {
  it('renders valid 1200x630 PNG bytes for both default and player OG cards via satori + resvg', async () => {
    const defaultResult = await renderOgCardPngWithMeta({ year: 2026, themeId: 'neon' });
    expect(defaultResult.fallback).toBe(false);
    assertValidPngDimensions(defaultResult.bytes, OG_WIDTH, OG_HEIGHT);

    const playerStats = LEGENDS_SNAPSHOT.legends[0]!.stats;
    const playerResult = await renderOgCardPngWithMeta({
      stats: playerStats,
      themeId: 'editorial',
      year: playerStats.year,
    });
    expect(playerResult.fallback).toBe(false);
    assertValidPngDimensions(playerResult.bytes, OG_WIDTH, OG_HEIGHT);
  });

  it('ships valid 1200x630 public/og-default.png fallback on disk', () => {
    const ogDefaultPath = path.join(ROOT_DIR, 'public', 'og-default.png');
    expect(fs.existsSync(ogDefaultPath)).toBe(true);
    const bytes = new Uint8Array(fs.readFileSync(ogDefaultPath));
    assertValidPngDimensions(bytes, OG_WIDTH, OG_HEIGHT);
  });
});

describe('P3-M4 Upstash Wire Format & Concurrent Isolation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts Upstash command array ["SET", key, value, "EX", ttl] in createUpstashCacheStore.set', async () => {
    let seenUrl = '';
    let seenInit: RequestInit | undefined;

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = String(input);
      seenInit = init;
      return new Response(JSON.stringify({ result: 'OK' }), { status: 200 });
    });

    const store = createUpstashCacheStore(
      'https://upstash.example.io/',
      'secret-token',
      mockFetch as typeof fetch,
    );

    const sampleStats = LEGENDS_SNAPSHOT.legends[0]!.stats;
    const payload: EdgeCachedWrappedPayload = {
      version: EDGE_CACHE_VERSION,
      savedAt: 1_780_000_000_000,
      cacheKey: 'cw:edge:v1:2026|cc=hikaru|li=|tz=UTC',
      stats: sampleStats,
      opponents: [],
    };

    await store.set(payload.cacheKey, payload, 86_400);

    expect(seenUrl).toBe('https://upstash.example.io');
    expect(seenInit?.method).toBe('POST');
    const body = JSON.parse(String(seenInit?.body)) as string[];
    expect(body[0]).toBe('SET');
    expect(body[1]).toBe(payload.cacheKey);
    expect(typeof body[2]).toBe('string');
    expect(body[3]).toBe('EX');
    expect(body[4]).toBe('86400');

    const storedPayload = JSON.parse(body[2]!) as EdgeCachedWrappedPayload;
    for (const bucket of Object.values(storedPayload.stats.platformSpeedStats)) {
      expect(bucket?.history).toEqual([]);
    }
  });

  it('keeps globalThis.fetch untouched across concurrent handleWrappedEdgeRequest calls', async () => {
    const sentinelFetch = vi.fn(async () => {
      throw new Error('globalThis.fetch should never be called when fetchFn is provided');
    }) as unknown as typeof fetch;
    vi.stubGlobal('fetch', sentinelFetch);

    const makePlayerFetch = (player: string, delayMs: number): typeof fetch => {
      return (async (input: RequestInfo | URL) => {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        const url = String(input);
        if (url.endsWith(`/pub/player/${player}`)) {
          return new Response(JSON.stringify({ username: player }), { status: 200 });
        }
        if (url.endsWith('/games/archives')) {
          return new Response(
            JSON.stringify({
              archives: [`https://api.chess.com/pub/player/${player}/games/2026/05`],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/games/2026/05')) {
          return new Response(
            JSON.stringify({
              games: [
                {
                  url: `https://www.chess.com/game/live/${player}-1`,
                  end_time: Math.floor(Date.UTC(2026, 4, 15, 12, 0, 0) / 1000),
                  rated: true,
                  time_class: 'blitz',
                  rules: 'chess',
                  white: { username: player, rating: 1800, result: 'win' },
                  black: { username: 'opp_x', rating: 1750, result: 'resigned' },
                  pgn: '[Event "Live"]\n[TimeControl "180+0"]\n[Opening "Italian Game"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('Not found', { status: 404 });
      }) as typeof fetch;
    };

    const cache = createMemoryCacheStore();
    const [resA, resB] = await Promise.all([
      handleWrappedEdgeRequest(
        new Request('https://chesswrapped.com/api/wrapped?cc=alpha&y=2026&tz=UTC&stream=0'),
        { cache, fetchFn: makePlayerFetch('alpha', 15), rateLimit: false },
      ),
      handleWrappedEdgeRequest(
        new Request('https://chesswrapped.com/api/wrapped?cc=bravo&y=2026&tz=UTC&stream=0'),
        { cache, fetchFn: makePlayerFetch('bravo', 5), rateLimit: false },
      ),
    ]);

    expect(globalThis.fetch).toBe(sentinelFetch);
    expect(sentinelFetch).not.toHaveBeenCalled();
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);

    const bodyA = (await resA.json()) as { stats: { chessComHandle: string } };
    const bodyB = (await resB.json()) as { stats: { chessComHandle: string } };
    expect(bodyA.stats.chessComHandle).toBe('alpha');
    expect(bodyB.stats.chessComHandle).toBe('bravo');
  });
});

describe('P3-M4 Security Headers, Runtime Config, Assets & Theme Contrast', () => {
  it('enforces required vercel.json security headers, function settings, and rewrite exclusions', () => {
    const vercelPath = path.join(ROOT_DIR, 'vercel.json');
    const vercelConfig = JSON.parse(fs.readFileSync(vercelPath, 'utf8')) as {
      functions?: Record<string, { maxDuration?: number; includeFiles?: string }>;
      rewrites?: Array<{ source: string; destination: string }>;
      headers?: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
    };

    expect(vercelConfig.functions?.['api/wrapped.ts']?.maxDuration).toBe(30);
    expect(vercelConfig.functions?.['api/og.ts']?.includeFiles).toBe(
      'node_modules/@fontsource/*/files/*-latin-*.woff',
    );

    const spaRewrite = vercelConfig.rewrites?.find((r) => r.destination === '/index.html');
    expect(spaRewrite).toBeDefined();
    for (const excluded of [
      'api/',
      'assets/',
      'avatars/',
      'favicon.ico',
      'favicon.svg',
      'apple-touch-icon.png',
      'manifest.webmanifest',
      'robots.txt',
      'sitemap.xml',
      'og-default.png',
    ]) {
      expect(spaRewrite?.source).toContain(excluded.replace('.', '\\.'));
    }

    const rootHeaders = vercelConfig.headers?.find((h) => h.source === '/(.*)')?.headers ?? [];
    const rootHeaderMap = new Map(rootHeaders.map((h) => [h.key, h.value]));
    for (const key of [
      'Content-Security-Policy',
      'Strict-Transport-Security',
      'X-Content-Type-Options',
      'X-Frame-Options',
      'Referrer-Policy',
      'Permissions-Policy',
    ]) {
      expect(rootHeaderMap.has(key)).toBe(true);
    }

    const csp = rootHeaderMap.get('Content-Security-Policy') ?? '';
    expect(csp).not.toContain('fonts.googleapis.com');
    expect(csp).not.toContain('fonts.gstatic.com');
    expect(rootHeaderMap.get('X-Content-Type-Options')).toBe('nosniff');
    expect(rootHeaderMap.get('X-Frame-Options')).toBe('DENY');

    const apiHeaders = vercelConfig.headers?.find((h) => h.source === '/api/(.*)')?.headers ?? [];
    const apiHeaderMap = new Map(apiHeaders.map((h) => [h.key, h.value]));
    for (const key of [
      'Strict-Transport-Security',
      'X-Content-Type-Options',
      'X-Frame-Options',
      'Referrer-Policy',
      'Permissions-Policy',
    ]) {
      expect(apiHeaderMap.has(key)).toBe(true);
    }
  });

  it('ships all required public assets, omits public/data/legends.json, and omits Google Fonts from index.html', () => {
    for (const asset of [
      'favicon.svg',
      'favicon.ico',
      'apple-touch-icon.png',
      'manifest.webmanifest',
      'robots.txt',
      'sitemap.xml',
      'og-default.png',
    ]) {
      const fullPath = path.join(ROOT_DIR, 'public', asset);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(0);
    }

    expect(fs.existsSync(path.join(ROOT_DIR, 'public', 'data', 'legends.json'))).toBe(false);

    const indexHtml = fs.readFileSync(path.join(ROOT_DIR, 'index.html'), 'utf8');
    expect(indexHtml).not.toContain('fonts.googleapis.com');
    expect(indexHtml).not.toContain('fonts.gstatic.com');
  });

  it('passes WCAG AA contrast verification across all 10 themes', () => {
    const reports = verifyAllThemesContrast();
    expect(reports).toHaveLength(THEME_ORDER.length);
    for (const report of reports) {
      expect(report.passesAll).toBe(true);
    }
  });
});

describe('P3-M4 API Handler Export Contracts', () => {
  it('exports Vercel Web Standard { fetch } for wrapped, og, and health, and edge config + function for avatar', async () => {
    expect(typeof wrappedHandler).toBe('object');
    expect(typeof wrappedHandler.fetch).toBe('function');

    expect(typeof ogHandler).toBe('object');
    expect(typeof ogHandler.fetch).toBe('function');

    expect(typeof healthHandler).toBe('object');
    expect(typeof healthHandler.fetch).toBe('function');

    expect(avatarConfig).toEqual({ runtime: 'edge' });
    expect(typeof avatarHandler).toBe('function');

    const healthRes = await healthHandler.fetch(new Request('https://chesswrapped.com/api/health'));
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; status: string };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.status).toBe('healthy');
  });
});
