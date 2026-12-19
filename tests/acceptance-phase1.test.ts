import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtmlRaw from '../index.html?raw';
import {
  buildCacheKey,
  CACHE_TTL_MS,
  readCachedSummary,
  writeCachedSummary,
} from '../src/data/cache.js';
import { findHeadToHead, findMutualOpponents } from '../src/engine/rivalry.js';
import { verifyAllThemesContrast } from '../src/themes/contrast.js';
import { PALETTE, THEME_ORDER, THEMES } from '../src/themes/tokens.js';
import type { NormalizedGame, WorkerProgressPayload } from '../src/types/index.js';
import { REQUIRED_FONT_FAMILIES, waitForFontsReady } from '../src/utils/fonts.js';
import { sfx } from '../src/utils/sfx.js';
import { aggregateGamesInWorker, runWrappedInWorker } from '../src/workers/workerClient.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function buildSyntheticGames(count: number, year = 2026): NormalizedGame[] {
  const jan1 = Date.UTC(year, 0, 2, 12, 0, 0);
  const games: NormalizedGame[] = new Array(count);

  const openings = [
    'Sicilian Defense',
    'Italian Game',
    'London System',
    'Caro-Kann Defense',
    'Vienna Gambit',
    'French Defense',
  ];

  for (let i = 0; i < count; i++) {
    const isChessCom = i % 2 === 0;
    const tcIdx = i % 10;
    const timeClass = tcIdx < 4 ? 'bullet' : tcIdx < 8 ? 'blitz' : tcIdx === 8 ? 'rapid' : 'daily';
    const outcome = i % 5 === 0 ? 'loss' : i % 7 === 0 ? 'draw' : 'win';
    const ts = jan1 + i * 2_400_000; // Spread evenly across 2026 (~277 days)
    const isFlag =
      (timeClass === 'bullet' || timeClass === 'blitz') && outcome === 'win' && i % 20 === 0;

    games[i] = {
      id: `acc-${i}`,
      platform: isChessCom ? 'chesscom' : 'lichess',
      timestamp: ts,
      startTimestamp: ts - 90_000,
      timeClass,
      rated: true,
      variant: isChessCom ? 'chess' : 'standard',
      myColor: i % 2 === 0 ? 'white' : 'black',
      myRating: isChessCom ? 1500 + (i % 120) : 1750 + (i % 90),
      oppRating: 1520 + (i % 100),
      oppName: `Rival_${i % 250}`,
      outcome,
      termination: isFlag ? 'timeout' : 'normal',
      isTimeout: isFlag,
      isFlagWin: isFlag,
      moves: 24 + (i % 20),
      sanMoves:
        i % 3 === 0
          ? ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O', 'Nf6']
          : ['d4', 'd5', 'c4', 'c6', 'Nc3', 'Nf6'],
      opening: openings[i % openings.length],
      rawOpening: openings[i % openings.length],
      url: isChessCom ? `https://www.chess.com/game/live/${i}` : `https://lichess.org/game${i}`,
      clock:
        timeClass === 'daily'
          ? undefined
          : {
              baseSeconds: timeClass === 'bullet' ? 60 : 180,
              incrementSeconds: 0,
              myLastClockSec: isFlag ? 3.2 : 18.5,
              oppLastClockSec: isFlag ? 2.1 : 22.0,
              minRemainingClockSec: isFlag ? 2.1 : 18.5,
              openingAvgSecPerMove: 2.1,
              openingMoveSamples: 6,
              endgameAvgSecPerMove: null,
              endgameMoveSamples: 0,
            },
    };
  }

  return games;
}

function readSrcIndexCss(): string {
  const proc = (
    globalThis as {
      process?: {
        cwd: () => string;
        getBuiltinModule?: (id: string) => unknown;
      };
    }
  ).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as
    { readFileSync: (filePath: string, encoding: string) => string } | undefined;
  const path = proc?.getBuiltinModule?.('node:path') as
    { resolve: (...segments: string[]) => string } | undefined;
  if (!fs || !path) {
    throw new Error('node:fs / node:path builtins unavailable in test runtime');
  }
  return fs.readFileSync(path.resolve(proc!.cwd(), 'src', 'index.css'), 'utf8');
}

describe('Phase 1 Black-Box Acceptance Suite', () => {
  const originalWorker = globalThis.Worker;

  beforeEach(() => {
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
  });

  afterEach(() => {
    globalThis.Worker = originalWorker;
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    vi.restoreAllMocks();
  });

  it('verifies index.html, src/index.css, and font readiness for all 4 required font families', async () => {
    const indexCssRaw = readSrcIndexCss();

    // 1. Google Fonts preconnect & stylesheet in index.html
    expect(indexHtmlRaw).toContain('https://fonts.googleapis.com');
    expect(indexHtmlRaw).toContain('https://fonts.gstatic.com');
    for (const fontParam of ['Syne', 'Space+Grotesk', 'JetBrains+Mono', 'Instrument+Serif']) {
      expect(indexHtmlRaw).toContain(fontParam);
    }

    // 2. Self-hosted @fontsource imports & CSS tokens in src/index.css
    for (const pkg of [
      '@fontsource/syne/700.css',
      '@fontsource/syne/800.css',
      '@fontsource/space-grotesk/500.css',
      '@fontsource/space-grotesk/700.css',
      '@fontsource/jetbrains-mono/500.css',
      '@fontsource/jetbrains-mono/700.css',
      '@fontsource/instrument-serif/400.css',
      '@fontsource/instrument-serif/400-italic.css',
    ]) {
      expect(indexCssRaw).toContain(pkg);
    }

    for (const cssVar of ['--font-display', '--font-sans', '--font-mono', '--font-serif']) {
      expect(indexCssRaw).toContain(cssVar);
    }

    for (const hex of Object.values(PALETTE)) {
      expect(indexCssRaw.toLowerCase()).toContain(hex.toLowerCase());
    }

    // 3. Runtime font readiness & SFX default mute guarantee
    expect(REQUIRED_FONT_FAMILIES).toEqual([
      'Syne',
      'Space Grotesk',
      'JetBrains Mono',
      'Instrument Serif',
    ]);
    const fontRes = await waitForFontsReady(500);
    expect(fontRes.ready).toBe(true);
    expect(sfx.isEnabled()).toBe(false);
    expect(sfx.playLowTimeWarning()).toBe(false);
    expect(sfx.playRevealCadence()).toBe(false);
  });

  it('verifies WCAG AA contrast across all 4 theme presets (neon, editorial, felt, midnight)', () => {
    expect(THEME_ORDER).toContain('neon');
    expect(THEME_ORDER).toContain('editorial');
    expect(THEME_ORDER).toContain('felt');
    expect(THEME_ORDER).toContain('midnight');
    expect(THEME_ORDER.length).toBeGreaterThanOrEqual(4);
    const reports = verifyAllThemesContrast(THEMES);
    expect(reports).toHaveLength(THEME_ORDER.length);

    for (const report of reports) {
      expect(report.passesAll, `Theme ${report.themeId} failed contrast check`).toBe(true);
      const normalPairs = report.pairs.filter((p) => p.requiredRatio === 4.5);
      const uiPairs = report.pairs.filter((p) => p.requiredRatio === 3.0);
      expect(normalPairs.length).toBeGreaterThanOrEqual(10);
      expect(uiPairs.length).toBeGreaterThanOrEqual(1);

      for (const pair of report.pairs) {
        expect(pair.ratio).toBeGreaterThanOrEqual(pair.requiredRatio);
        expect(pair.passes).toBe(true);
      }
    }
  });

  it('aggregates 10,000 games end-to-end via aggregateGamesInWorker with progress streaming', async () => {
    (globalThis as unknown as { Worker?: typeof Worker }).Worker = undefined;

    const games = buildSyntheticGames(10_000, 2026);
    const progressEvents: WorkerProgressPayload[] = [];

    const { promise } = aggregateGamesInWorker(
      {
        chessComHandle: 'SpeedGrinderCC',
        lichessHandle: 'SpeedGrinderLI',
        year: 2026,
        timeZone: 'UTC',
        games,
      },
      (p) => progressEvents.push(p),
    );

    const result = await promise;

    expect(progressEvents.length).toBeGreaterThanOrEqual(2);
    expect(progressEvents[0].phase).toBe('aggregating');
    expect(progressEvents[progressEvents.length - 1]).toMatchObject({
      phase: 'complete',
      pct: 100,
      gamesParsed: 10_000,
    });

    expect(result.stats.totalGames).toBe(10_000);
    expect(result.stats.chessComGames).toBe(5_000);
    expect(result.stats.lichessGames).toBe(5_000);
    expect(result.stats.heatmapDays.reduce((a, b) => a + b, 0)).toBe(10_000);
    expect(result.stats.monthlyCounts.reduce((a, b) => a + b, 0)).toBe(10_000);
    expect(result.stats.heatmapColumns).toBe(53);
    expect(result.stats.viralCounters.castling.kingside).toBeGreaterThan(0);
    expect(result.stats.archetype.id).toBeTruthy();
    expect(result.opponents.length).toBe(250);
  }, 30_000);

  it('runs combined Chess.com + Lichess normalization -> runWrappedInWorker -> 24h cache -> findHeadToHead end-to-end', async () => {
    (globalThis as unknown as { Worker?: typeof Worker }).Worker = undefined;

    const ccPgnWin = [
      '[Event "Live Chess"]',
      '[UTCDate "2026.06.10"]',
      '[UTCTime "14:00:00"]',
      '[TimeControl "180+0"]',
      '[Opening "Vienna Game: Vienna Gambit"]',
      '',
      '1. e4 {[%clk 0:02:58.0]} 1... e5 {[%clk 0:02:55.0]} 2. Nc3 {[%clk 0:02:50.0]} 2... Nf6 {[%clk 0:00:04.5]} 1-0',
    ].join('\n');

    const ccPgnEarlyDisconnect = [
      '[Event "Live Chess"]',
      '[UTCDate "2026.06.11"]',
      '[UTCTime "14:00:00"]',
      '[TimeControl "180+0"]',
      '[Opening "Sicilian Defense"]',
      '',
      '1. e4 {[%clk 0:02:58.0]} 1... c5 {[%clk 0:02:20.0]} 2. Nf3 {[%clk 0:02:55.0]} 2... d6 {[%clk 0:02:10.0]} 1-0',
    ].join('\n');

    const ccDecBoundaryPgn = [
      '[Event "Live Chess"]',
      '[UTCDate "2025.12.31"]',
      '[UTCTime "23:55:00"]',
      '[TimeControl "180+0"]',
      '',
      '1. d4 {[%clk 0:02:58.0]} 1... d5 {[%clk 0:02:58.0]} 2. c4 {[%clk 0:02:55.0]} 2... c6 {[%clk 0:02:54.0]} 1-0',
    ].join('\n');

    const liGame1 = JSON.stringify({
      id: 'li-g1',
      rated: true,
      variant: 'standard',
      speed: 'rapid',
      createdAt: Date.UTC(2026, 6, 15, 16, 0, 0),
      lastMoveAt: Date.UTC(2026, 6, 15, 16, 12, 0),
      status: 'mate',
      winner: 'white',
      players: {
        white: { user: { id: 'wrappedhero', name: 'WrappedHero' }, rating: 1920 },
        black: { user: { id: 'rivalboss', name: 'RivalBoss' }, rating: 1850 },
      },
      opening: { eco: 'B21', name: 'Sicilian Defense: Smith-Morra Gambit' },
      moves: 'e4 c5 d4 cxd4 c3 dxc3',
      clocks: [60000, 60000, 59000, 58500, 58000, 57000],
      clock: { initial: 600, increment: 0 },
    });

    const liGame2 = JSON.stringify({
      id: 'li-g2',
      rated: true,
      variant: 'standard',
      speed: 'rapid',
      createdAt: Date.UTC(2026, 6, 16, 16, 0, 0),
      lastMoveAt: Date.UTC(2026, 6, 16, 16, 10, 0),
      status: 'resign',
      winner: 'black',
      players: {
        white: { user: { id: 'sharedfriend', name: 'SharedFriend' }, rating: 1900 },
        black: { user: { id: 'wrappedhero', name: 'WrappedHero' }, rating: 1910 },
      },
      opening: { eco: 'C50', name: 'Italian Game' },
      moves: 'e4 e5 Nf3 Nc6',
      clocks: [60000, 60000, 58000, 57500],
      clock: { initial: 600, increment: 0 },
    });

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/wrappedhero') {
        return jsonResponse({
          username: 'WrappedHero',
          name: 'Wrapped Hero',
          url: 'https://www.chess.com/member/wrappedhero',
        });
      }
      if (url === 'https://api.chess.com/pub/player/wrappedhero/games/archives') {
        return jsonResponse({
          archives: [
            'https://api.chess.com/pub/player/wrappedhero/games/2025/12',
            'https://api.chess.com/pub/player/wrappedhero/games/2026/06',
          ],
        });
      }
      if (url.endsWith('/2025/12')) {
        // UTC Dec 31 23:55 -> 2025 in UTC, must be excluded when timeZone === 'UTC'
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/dec-prev',
              end_time: Math.floor(Date.UTC(2025, 11, 31, 23, 55, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: ccDecBoundaryPgn,
              white: { username: 'WrappedHero', rating: 1450, result: 'win' },
              black: { username: 'BoundaryOpp', rating: 1440, result: 'resigned' },
            },
          ],
        });
      }
      if (url.endsWith('/2026/06')) {
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/cc-1',
              end_time: Math.floor(Date.UTC(2026, 5, 10, 14, 3, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: ccPgnWin,
              white: { username: 'WrappedHero', rating: 1500, result: 'win' },
              black: { username: 'RivalBoss', rating: 1490, result: 'timeout' },
            },
            {
              url: 'https://www.chess.com/game/live/cc-2',
              end_time: Math.floor(Date.UTC(2026, 5, 11, 14, 3, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: ccPgnEarlyDisconnect,
              white: { username: 'WrappedHero', rating: 1525, result: 'win' },
              black: { username: 'RivalBoss', rating: 1505, result: 'timeout' },
            },
          ],
        });
      }
      if (url === 'https://lichess.org/api/user/WrappedHero') {
        return jsonResponse({ id: 'wrappedhero', username: 'WrappedHero' });
      }
      if (url.startsWith('https://lichess.org/api/games/user/WrappedHero')) {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(`${liGame1}\n`));
            controller.enqueue(encoder.encode(`${liGame2}`));
            controller.close();
          },
        });
        return new Response(stream, { status: 200 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);

    const progressEvents: WorkerProgressPayload[] = [];
    const { promise } = runWrappedInWorker(
      {
        chessComUser: '@WrappedHero',
        lichessUser: 'WrappedHero',
        year: 2026,
        timeZone: 'UTC',
      },
      (p) => progressEvents.push(p),
    );

    const wrapped = await promise;

    // Progress phases streamed across both platforms -> aggregating -> complete
    const phases = new Set(progressEvents.map((p) => p.phase));
    expect(phases.has('fetching_chesscom')).toBe(true);
    expect(phases.has('fetching_lichess')).toBe(true);
    expect(phases.has('aggregating')).toBe(true);
    expect(phases.has('complete')).toBe(true);

    // Combined normalized stats (2 Chess.com in 2026 + 2 Lichess in 2026; Dec 2025 excluded)
    expect(wrapped.stats.totalGames).toBe(4);
    expect(wrapped.stats.chessComGames).toBe(2);
    expect(wrapped.stats.lichessGames).toBe(2);
    expect(wrapped.stats.eloDelta).toBe(25); // primary chesscom:blitz 1500 -> 1525 (or tie-breaker blitz > rapid)
    expect(wrapped.stats.peakRating).toBe(1920);
    expect(wrapped.stats.peakPlatform).toBe('lichess');
    expect(wrapped.stats.peakFormat).toBe('Rapid');
    expect(wrapped.stats.flagWins).toBe(1); // Only cc-1 (oppLastClockSec 4.5s <= 10s), cc-2 has 130s left
    expect(wrapped.stats.midnightStatus).toBe('no_midnight_games');
    expect(wrapped.stats.midnightStatusLabel).toBe('0 games after midnight');

    // Persist to 24h localStorage cache & verify Rivalry Head-to-Head + Mutual Opponents from cache
    const cacheKey = buildCacheKey({
      chessComUser: 'wrappedhero',
      lichessUser: 'wrappedhero',
      year: 2026,
      timeZone: 'UTC',
    });
    const savedAt = 1_770_000_000_000;
    writeCachedSummary(cacheKey, wrapped.stats, wrapped.opponents, savedAt);

    const cached = readCachedSummary(cacheKey, savedAt + 60_000);
    expect(cached).not.toBeNull();
    expect(cached?.stats.totalGames).toBe(4);

    // RivalBoss played on BOTH platforms; platform-scoped H2H separates them cleanly
    const h2hCcOnly = findHeadToHead(cached!.opponents, { chessCom: 'RivalBoss' });
    expect(h2hCcOnly.totalGames).toBe(2);
    expect(h2hCcOnly.byPlatform.chesscom).toEqual({ p1Wins: 2, draws: 0, p2Wins: 0 });
    expect(h2hCcOnly.byPlatform.lichess).toEqual({ p1Wins: 0, draws: 0, p2Wins: 0 });

    const h2hBoth = findHeadToHead(cached!.opponents, {
      chessCom: 'RivalBoss',
      lichess: 'RivalBoss',
    });
    expect(h2hBoth.totalGames).toBe(3);
    expect(h2hBoth.p1Wins).toBe(3);
    expect(h2hBoth.bySpeed.blitz.p1Wins).toBe(2);
    expect(h2hBoth.bySpeed.rapid.p1Wins).toBe(1);

    // Mutual opponents from cached summary
    const friendOpponents = [
      {
        oppName: 'SharedFriend',
        oppLower: 'sharedfriend',
        platform: 'lichess' as const,
        games: 1,
        wins: 1,
        draws: 0,
        losses: 0,
        scorePct: 100,
        bySpeed: {
          bullet: { w: 0, d: 0, l: 0 },
          blitz: { w: 0, d: 0, l: 0 },
          rapid: { w: 1, d: 0, l: 0 },
          daily: { w: 0, d: 0, l: 0 },
        },
        lastTimestamp: Date.UTC(2026, 6, 16, 16, 0, 0),
      },
    ];
    const mutuals = findMutualOpponents(cached!.opponents, friendOpponents);
    expect(mutuals).toHaveLength(1);
    expect(mutuals[0].oppLower).toBe('sharedfriend');
    expect(mutuals[0].platform).toBe('lichess');

    // 24h TTL expiration verified
    expect(readCachedSummary(cacheKey, savedAt + CACHE_TTL_MS)).toBeNull();
  });
});
