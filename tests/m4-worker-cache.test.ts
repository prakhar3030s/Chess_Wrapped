import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCacheKey,
  CACHE_PREFIX,
  CACHE_TTL_MS,
  clearExpiredCaches,
  readCachedSummary,
  writeCachedSummary,
} from '../src/data/cache.js';
import { compactOpponentsForCache, compactStatsForCache } from '../src/data/cacheCompaction.js';
import * as chessComClient from '../src/data/chessComClient.js';
import * as lichessClient from '../src/data/lichessClient.js';
import { computeWrappedStats } from '../src/engine/forensics.js';
import { extractOpponentRecords, findHeadToHead } from '../src/engine/rivalry.js';
import {
  ApiClientError,
  type NormalizedGame,
  type PlatformFetchResult,
  type WorkerProgressPayload,
  type WorkerRequestMessage,
  type WorkerResponseMessage,
} from '../src/types/index.js';
import { aggregateGamesInWorker, runWrappedInWorker } from '../src/workers/workerClient.js';
import { runForensicsTask, WorkerTaskError } from '../src/workers/workerHandlers.js';

function makeGame(overrides: Partial<NormalizedGame> = {}): NormalizedGame {
  const ts = overrides.timestamp ?? Date.UTC(2026, 4, 15, 14, 0, 0);
  return {
    id: overrides.id ?? `g-${Math.random().toString(36).slice(2, 8)}`,
    platform: 'chesscom',
    timestamp: ts,
    startTimestamp: overrides.startTimestamp ?? ts - 180_000,
    timeClass: 'blitz',
    rated: true,
    variant: 'chess',
    myColor: 'white',
    myRating: 1550,
    oppRating: 1540,
    oppName: 'RivalOne',
    outcome: 'win',
    termination: 'checkmated',
    isTimeout: false,
    isFlagWin: false,
    moves: 28,
    sanMoves: ['e4', 'e5', 'Nf3', 'Nc6'],
    opening: 'Italian Game',
    rawOpening: 'Italian Game',
    url: 'https://www.chess.com/game/live/1',
    ...overrides,
  };
}

describe('M4: 24h Cache & Option-Aware Keys', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('normalizes handles and differentiates FetchOptions in buildCacheKey', () => {
    const baseKey = buildCacheKey({
      chessComUser: '  @Hikaru ',
      lichessUser: ' @DrNykterstein ',
      year: 2026,
      timeZone: 'America/New_York',
    });
    const sameKey = buildCacheKey({
      chessComUser: 'hikaru',
      lichessUser: 'drnykterstein',
      year: 2026,
      timeZone: 'America/New_York',
      options: {
        includeUnrated: true,
        includeVariants: false,
        includeAborted: false,
        maxGames: 10_000,
      },
    });
    expect(baseKey).toBe(sameKey);
    expect(baseKey.startsWith(CACHE_PREFIX)).toBe(true);

    const noUnrated = buildCacheKey({
      chessComUser: 'hikaru',
      lichessUser: 'drnykterstein',
      year: 2026,
      timeZone: 'America/New_York',
      options: { includeUnrated: false },
    });
    const withVariants = buildCacheKey({
      chessComUser: 'hikaru',
      lichessUser: 'drnykterstein',
      year: 2026,
      timeZone: 'America/New_York',
      options: { includeVariants: true },
    });
    const withAborted = buildCacheKey({
      chessComUser: 'hikaru',
      lichessUser: 'drnykterstein',
      year: 2026,
      timeZone: 'America/New_York',
      options: { includeAborted: true },
    });
    const lowerMax = buildCacheKey({
      chessComUser: 'hikaru',
      lichessUser: 'drnykterstein',
      year: 2026,
      timeZone: 'America/New_York',
      options: { maxGames: 2500 },
    });
    const diffTz = buildCacheKey({
      chessComUser: 'hikaru',
      lichessUser: 'drnykterstein',
      year: 2026,
      timeZone: 'Asia/Kolkata',
    });

    expect(new Set([baseKey, noUnrated, withVariants, withAborted, lowerMax, diffTz]).size).toBe(6);
  });

  it('enforces 24h TTL expiry, clears expired entries, and preserves opponents for Bug Fix #6', () => {
    const games = [
      makeGame({ id: 'cc-1', platform: 'chesscom', oppName: 'MagnusCarlsen', outcome: 'win' }),
      makeGame({ id: 'cc-2', platform: 'chesscom', oppName: 'MagnusCarlsen', outcome: 'loss' }),
      makeGame({ id: 'li-1', platform: 'lichess', oppName: 'DrNykterstein', outcome: 'win' }),
    ];

    const stats = computeWrappedStats({
      chessComHandle: 'PlayerOne',
      lichessHandle: 'PlayerOneLi',
      year: 2026,
      timeZone: 'UTC',
      games,
    });
    const opponents = extractOpponentRecords(games);

    const key = buildCacheKey({
      chessComUser: 'PlayerOne',
      lichessUser: 'PlayerOneLi',
      year: 2026,
      timeZone: 'UTC',
    });
    const t0 = 1_700_000_000_000;

    writeCachedSummary(key, stats, opponents, t0);

    const hit = readCachedSummary(key, t0 + CACHE_TTL_MS - 1);
    expect(hit).not.toBeNull();
    expect(hit?.version).toBe(1);
    expect(hit?.stats.totalGames).toBe(3);

    // Bug Fix #6: Cached summary preserves opponents for platform-scoped Head-to-Head
    const h2hChessCom = findHeadToHead(hit!.opponents, { chessCom: '@MagnusCarlsen' });
    expect(h2hChessCom.totalGames).toBe(2);
    expect(h2hChessCom.p1Wins).toBe(1);
    expect(h2hChessCom.p2Wins).toBe(1);

    const h2hCrossPlatform = findHeadToHead(hit!.opponents, { lichess: 'MagnusCarlsen' });
    expect(h2hCrossPlatform.totalGames).toBe(0);

    // At exactly 24h TTL, entry expires and is evicted
    expect(readCachedSummary(key, t0 + CACHE_TTL_MS)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
  });

  it('clearExpiredCaches removes only expired/corrupted Chess Wrapped entries', () => {
    const stats = computeWrappedStats({ year: 2026, timeZone: 'UTC', games: [] });
    const t0 = 1_700_000_000_000;

    const expiredKey = buildCacheKey({ chessComUser: 'oldUser', year: 2026, timeZone: 'UTC' });
    const freshKey = buildCacheKey({ chessComUser: 'freshUser', year: 2026, timeZone: 'UTC' });
    const corruptKey = `${CACHE_PREFIX}corrupt`;

    writeCachedSummary(expiredKey, stats, [], t0);
    writeCachedSummary(freshKey, stats, [], t0 + CACHE_TTL_MS - 10_000);
    localStorage.setItem(corruptKey, '{not valid json');
    localStorage.setItem('unrelated_app_key', 'keep-me');

    const cleared = clearExpiredCaches(t0 + CACHE_TTL_MS);
    expect(cleared).toBe(2);
    expect(localStorage.getItem(expiredKey)).toBeNull();
    expect(localStorage.getItem(corruptKey)).toBeNull();
    expect(localStorage.getItem(freshKey)).not.toBeNull();
    expect(localStorage.getItem('unrelated_app_key')).toBe('keep-me');
  });

  it('handles QuotaExceededError gracefully by evicting oldest entries and retrying', () => {
    const stats = computeWrappedStats({ year: 2026, timeZone: 'UTC', games: [] });
    const t0 = 1_700_000_000_000;

    const oldestKey = buildCacheKey({ chessComUser: 'oldest', year: 2026, timeZone: 'UTC' });
    const newerKey = buildCacheKey({ chessComUser: 'newer', year: 2026, timeZone: 'UTC' });
    const targetKey = buildCacheKey({ chessComUser: 'target', year: 2026, timeZone: 'UTC' });

    writeCachedSummary(oldestKey, stats, [], t0);
    writeCachedSummary(newerKey, stats, [], t0 + 5_000);

    const origSetItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      k: string,
      v: string,
    ) {
      if (k === targetKey && localStorage.getItem(oldestKey) !== null) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      return origSetItem.call(this, k, v);
    });

    expect(() => writeCachedSummary(targetKey, stats, [], t0 + 10_000)).not.toThrow();
    expect(localStorage.getItem(oldestKey)).toBeNull();
    expect(localStorage.getItem(newerKey)).not.toBeNull();
    expect(readCachedSummary(targetKey, t0 + 10_000)).not.toBeNull();
  });

  it('safely returns null when localStorage is corrupted or unavailable', () => {
    const key = buildCacheKey({ chessComUser: 'alice', year: 2026, timeZone: 'UTC' });
    localStorage.setItem(key, JSON.stringify({ version: 99, savedAt: Date.now() }));
    expect(readCachedSummary(key)).toBeNull();

    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(readCachedSummary(key)).toBeNull();
  });

  it('compacts cached stats by stripping platformSpeedStats[*].history and capping opponents <= 500', () => {
    const games = [
      makeGame({
        id: 'h-1',
        platform: 'chesscom',
        timeClass: 'blitz',
        myRating: 1500,
        timestamp: Date.UTC(2026, 4, 10, 12, 0),
      }),
      makeGame({
        id: 'h-2',
        platform: 'chesscom',
        timeClass: 'blitz',
        myRating: 1545,
        timestamp: Date.UTC(2026, 4, 11, 12, 0),
      }),
    ];
    const stats = computeWrappedStats({
      chessComHandle: 'CompactUser',
      year: 2026,
      timeZone: 'UTC',
      games,
    });
    expect(stats.platformSpeedStats['chesscom:blitz']?.history).toHaveLength(2);

    const manyOpponents = Array.from({ length: 620 }, (_, i) => ({
      oppName: `Opp_${i}`,
      oppLower: `opp_${i}`,
      platform: 'chesscom' as const,
      games: (i % 10) + 1,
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
      lastTimestamp: Date.UTC(2026, 4, 1) + i * 1000,
    }));

    const compactedDirect = compactStatsForCache(stats);
    expect(compactedDirect.platformSpeedStats['chesscom:blitz']?.history).toEqual([]);
    expect(compactedDirect.platformSpeedStats['chesscom:blitz']?.peakRating).toBe(1545);
    expect(compactedDirect.platformSpeedStats['chesscom:blitz']?.eloDelta).toBe(45);
    // Original stats must remain unmutated
    expect(stats.platformSpeedStats['chesscom:blitz']?.history).toHaveLength(2);

    const compactedOpps = compactOpponentsForCache(manyOpponents);
    expect(compactedOpps).toHaveLength(500);
    expect(compactedOpps[0].games).toBe(10);

    const key = buildCacheKey({ chessComUser: 'CompactUser', year: 2026, timeZone: 'UTC' });
    const t0 = 1_700_000_000_000;
    writeCachedSummary(key, stats, manyOpponents, t0);

    const cached = readCachedSummary(key, t0 + 1000);
    expect(cached).not.toBeNull();
    expect(cached!.opponents).toHaveLength(500);
    expect(cached!.stats.platformSpeedStats['chesscom:blitz']?.history).toEqual([]);
    expect(cached!.stats.platformSpeedStats['chesscom:blitz']?.startRating).toBe(1500);
    expect(cached!.stats.platformSpeedStats['chesscom:blitz']?.endRating).toBe(1545);
    expect(cached!.stats.platformSpeedStats['chesscom:blitz']?.eloDelta).toBe(45);
  });
});

describe('M4: Web Worker Handlers & Client Fallback', () => {
  const originalWorker = globalThis.Worker;

  afterEach(() => {
    globalThis.Worker = originalWorker;
    vi.restoreAllMocks();
  });

  it('handles AGGREGATE_GAMES with progress callbacks and opponent extraction', async () => {
    const games = [
      makeGame({ id: 'a1', oppName: 'Bob', outcome: 'win' }),
      makeGame({ id: 'a2', oppName: 'Bob', outcome: 'loss' }),
    ];

    const progressEvents: WorkerProgressPayload[] = [];
    const req: WorkerRequestMessage = {
      type: 'AGGREGATE_GAMES',
      requestId: 'agg-1',
      payload: {
        chessComHandle: 'Alice',
        year: 2026,
        timeZone: 'UTC',
        games,
        warnings: ['Sample warning'],
      },
    };

    const res = await runForensicsTask(req, (p) => progressEvents.push(p));

    expect(res.stats.totalGames).toBe(2);
    expect(res.stats.wins).toBe(1);
    expect(res.stats.losses).toBe(1);
    expect(res.opponents).toHaveLength(1);
    expect(res.opponents[0].oppName).toBe('Bob');
    expect(res.warnings).toEqual(['Sample warning']);
    expect(progressEvents.map((p) => p.phase)).toEqual(['aggregating', 'complete']);
    expect(progressEvents[progressEvents.length - 1].pct).toBe(100);
  });

  it('RUN_WRAPPED succeeds when one platform has 0 games and the other has games', async () => {
    const ccEmpty: PlatformFetchResult = {
      profile: {
        platform: 'chesscom',
        username: 'dualplayer',
        displayName: 'DualPlayer',
        url: 'https://www.chess.com/member/dualplayer',
      },
      games: [],
      truncated: false,
      warnings: ['No Chess.com monthly archives found for 2026.'],
    };

    const liNonEmpty: PlatformFetchResult = {
      profile: {
        platform: 'lichess',
        username: 'DualPlayerLi',
        displayName: 'DualPlayerLi',
        url: 'https://lichess.org/@/DualPlayerLi',
      },
      games: [makeGame({ id: 'li-only', platform: 'lichess', oppName: 'LichessFoe' })],
      truncated: false,
      warnings: [],
    };

    vi.spyOn(chessComClient, 'fetchChessComGames').mockImplementation(async (_u, _y, _o, cb) => {
      cb?.({
        phase: 'fetching_chesscom',
        message: 'No Chess.com archives',
        gamesParsed: 0,
        pct: 100,
      });
      return ccEmpty;
    });
    vi.spyOn(lichessClient, 'fetchLichessGames').mockImplementation(async (_u, _y, _o, cb) => {
      cb?.({ phase: 'fetching_lichess', message: 'Streaming Lichess', gamesParsed: 1, pct: 100 });
      return liNonEmpty;
    });

    const progressEvents: WorkerProgressPayload[] = [];
    const res = await runForensicsTask(
      {
        type: 'RUN_WRAPPED',
        requestId: 'run-dual-1',
        payload: {
          chessComUser: 'dualplayer',
          lichessUser: 'DualPlayerLi',
          year: 2026,
          timeZone: 'UTC',
        },
      },
      (p) => progressEvents.push(p),
    );

    expect(res.stats.totalGames).toBe(1);
    expect(res.stats.lichessGames).toBe(1);
    expect(res.stats.chessComGames).toBe(0);
    expect(res.warnings).toContain('No Chess.com monthly archives found for 2026.');
    expect(res.opponents).toHaveLength(1);
    expect(progressEvents.some((p) => p.phase === 'fetching_chesscom')).toBe(true);
    expect(progressEvents.some((p) => p.phase === 'fetching_lichess')).toBe(true);
    expect(progressEvents.some((p) => p.phase === 'aggregating')).toBe(true);
    expect(progressEvents[progressEvents.length - 1].phase).toBe('complete');
  });

  it('RUN_WRAPPED emits NO_GAMES only when combined games are empty and maps ApiClientError codes', async () => {
    vi.spyOn(chessComClient, 'fetchChessComGames').mockResolvedValue({
      profile: {
        platform: 'chesscom',
        username: 'empty',
        displayName: 'empty',
        url: 'https://www.chess.com/member/empty',
      },
      games: [],
      truncated: false,
      warnings: [],
    });
    vi.spyOn(lichessClient, 'fetchLichessGames').mockResolvedValue({
      profile: {
        platform: 'lichess',
        username: 'empty',
        displayName: 'empty',
        url: 'https://lichess.org/@/empty',
      },
      games: [],
      truncated: false,
      warnings: [],
    });

    await expect(
      runForensicsTask(
        {
          type: 'RUN_WRAPPED',
          requestId: 'run-empty',
          payload: { chessComUser: 'empty', lichessUser: 'empty', year: 2026, timeZone: 'UTC' },
        },
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'NO_GAMES' });

    vi.spyOn(chessComClient, 'fetchChessComGames').mockRejectedValue(
      new ApiClientError('NOT_FOUND', 'Player missing', { status: 404, platform: 'chesscom' }),
    );

    await expect(
      runForensicsTask(
        {
          type: 'RUN_WRAPPED',
          requestId: 'run-404',
          payload: { chessComUser: 'missing_user', year: 2026, timeZone: 'UTC' },
        },
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('fetches dual handles concurrently via Promise.allSettled and preserves partial success with warnings', async () => {
    let ccStarted = false;
    let liStarted = false;
    let bothStartedBeforeResolve = false;

    let resolveCc!: (res: PlatformFetchResult) => void;
    let resolveLi!: (res: PlatformFetchResult) => void;

    vi.spyOn(chessComClient, 'fetchChessComGames').mockImplementation(
      () =>
        new Promise<PlatformFetchResult>((resolve) => {
          ccStarted = true;
          if (liStarted) bothStartedBeforeResolve = true;
          resolveCc = resolve;
        }),
    );
    vi.spyOn(lichessClient, 'fetchLichessGames').mockImplementation(
      () =>
        new Promise<PlatformFetchResult>((resolve) => {
          liStarted = true;
          if (ccStarted) bothStartedBeforeResolve = true;
          resolveLi = resolve;
        }),
    );

    const concurrentPromise = runForensicsTask(
      {
        type: 'RUN_WRAPPED',
        requestId: 'run-concurrent',
        payload: { chessComUser: 'cc_u', lichessUser: 'li_u', year: 2026, timeZone: 'UTC' },
      },
      () => {},
    );

    await Promise.resolve();
    expect(ccStarted).toBe(true);
    expect(liStarted).toBe(true);
    expect(bothStartedBeforeResolve).toBe(true);

    resolveCc({
      profile: {
        platform: 'chesscom',
        username: 'cc_u',
        displayName: 'cc_u',
        url: 'https://www.chess.com/member/cc_u',
      },
      games: [makeGame({ id: 'cc-conc', platform: 'chesscom' })],
      truncated: false,
      warnings: [],
    });
    resolveLi({
      profile: {
        platform: 'lichess',
        username: 'li_u',
        displayName: 'li_u',
        url: 'https://lichess.org/@/li_u',
      },
      games: [makeGame({ id: 'li-conc', platform: 'lichess' })],
      truncated: false,
      warnings: [],
    });

    const concurrentRes = await concurrentPromise;
    expect(concurrentRes.stats.totalGames).toBe(2);
    expect(concurrentRes.warnings).toEqual([]);

    // Partial success: Chess.com rejects, Lichess succeeds -> preserves Lichess + warning
    vi.spyOn(chessComClient, 'fetchChessComGames').mockRejectedValue(
      new ApiClientError('API_ERROR', 'Chess.com 503', { status: 503, platform: 'chesscom' }),
    );
    vi.spyOn(lichessClient, 'fetchLichessGames').mockResolvedValue({
      profile: {
        platform: 'lichess',
        username: 'li_only',
        displayName: 'LichessHero',
        url: 'https://lichess.org/@/li_only',
      },
      games: [makeGame({ id: 'li-surv', platform: 'lichess', oppName: 'LichessOpp' })],
      truncated: false,
      warnings: [],
    });

    const partialRes = await runForensicsTask(
      {
        type: 'RUN_WRAPPED',
        requestId: 'run-partial-cc-fail',
        payload: { chessComUser: 'broken_cc', lichessUser: 'li_only', year: 2026, timeZone: 'UTC' },
      },
      () => {},
    );
    expect(partialRes.stats.totalGames).toBe(1);
    expect(partialRes.stats.lichessHandle).toBe('LichessHero');
    expect(partialRes.stats.chessComHandle).toBe('');
    expect(partialRes.warnings.some((w) => w.includes('Chess.com fetch failed'))).toBe(true);

    // Total failure: both reject -> throws
    vi.spyOn(lichessClient, 'fetchLichessGames').mockRejectedValue(
      new ApiClientError('RATE_LIMITED', 'Lichess 429', { status: 429, platform: 'lichess' }),
    );
    await expect(
      runForensicsTask(
        {
          type: 'RUN_WRAPPED',
          requestId: 'run-both-fail',
          payload: {
            chessComUser: 'broken_cc',
            lichessUser: 'broken_li',
            year: 2026,
            timeZone: 'UTC',
          },
        },
        () => {},
      ),
    ).rejects.toMatchObject({ code: 'API_ERROR' });
  });

  it('falls back cleanly to main thread when Worker is undefined and supports cancel()', async () => {
    (globalThis as unknown as { Worker?: typeof Worker }).Worker = undefined;

    vi.spyOn(chessComClient, 'fetchChessComGames').mockImplementation(
      async (_u, _y, opts, onProgress) => {
        onProgress?.({
          phase: 'fetching_chesscom',
          message: 'Fetching...',
          gamesParsed: 1,
          pct: 50,
        });
        if (opts?.signal?.aborted) {
          throw new ApiClientError('ABORTED', 'Aborted', { platform: 'chesscom' });
        }
        return {
          profile: {
            platform: 'chesscom',
            username: 'alice',
            displayName: 'Alice',
            url: 'https://www.chess.com/member/alice',
          },
          games: [makeGame({ id: 'fb-1' })],
          truncated: false,
          warnings: [],
        };
      },
    );

    const progress: WorkerProgressPayload[] = [];
    const { promise } = runWrappedInWorker(
      { chessComUser: 'alice', year: 2026, timeZone: 'UTC' },
      (p) => progress.push(p),
    );
    const res = await promise;
    expect(res.stats.totalGames).toBe(1);
    expect(progress.some((p) => p.phase === 'complete')).toBe(true);

    // Test cancel() on main-thread fallback
    let rejectPending: ((err: unknown) => void) | null = null;
    vi.spyOn(chessComClient, 'fetchChessComGames').mockImplementation((_u, _y, opts) => {
      return new Promise((_resolve, reject) => {
        rejectPending = reject;
        opts?.signal?.addEventListener(
          'abort',
          () => reject(new ApiClientError('ABORTED', 'Aborted', { platform: 'chesscom' })),
          { once: true },
        );
      });
    });

    const abortedTask = runWrappedInWorker({ chessComUser: 'alice', year: 2026, timeZone: 'UTC' });
    abortedTask.cancel();
    expect(rejectPending).not.toBeNull();
    await expect(abortedTask.promise).rejects.toBeInstanceOf(WorkerTaskError);
    await expect(abortedTask.promise).rejects.toMatchObject({ code: 'ABORTED' });
  });

  it('uses Web Worker messaging (PROGRESS, RESULT, ERROR, CANCEL) when Worker is defined', async () => {
    const postedMessages: WorkerRequestMessage[] = [];
    const terminateMock = vi.fn();
    let latestWorker: MockWorker | null = null;

    class MockWorker {
      public onmessage: ((ev: MessageEvent<WorkerResponseMessage>) => void) | null = null;
      public onerror: ((ev: ErrorEvent) => void) | null = null;
      public terminate = terminateMock;

      constructor(_url: URL, _opts?: WorkerOptions) {
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        latestWorker = this;
      }

      public postMessage(msg: WorkerRequestMessage): void {
        postedMessages.push(msg);
      }
    }

    (globalThis as unknown as { Worker: typeof Worker }).Worker =
      MockWorker as unknown as typeof Worker;

    const externalController = new AbortController();
    const progressEvents: WorkerProgressPayload[] = [];
    const { promise } = runWrappedInWorker(
      {
        chessComUser: 'hikaru',
        year: 2026,
        timeZone: 'UTC',
        options: { includeUnrated: false, signal: externalController.signal },
      },
      (p) => progressEvents.push(p),
      true,
    );

    expect(postedMessages).toHaveLength(1);
    const req = postedMessages[0];
    expect(req.type).toBe('RUN_WRAPPED');
    if (req.type === 'RUN_WRAPPED') {
      // AbortSignal must be stripped so postMessage never fails structured cloning
      expect(req.payload.options?.signal).toBeUndefined();
      expect(req.payload.options?.includeUnrated).toBe(false);
    }

    latestWorker!.onmessage?.(
      new MessageEvent<WorkerResponseMessage>('message', {
        data: {
          type: 'PROGRESS',
          requestId: req.requestId,
          progress: {
            phase: 'fetching_chesscom',
            message: 'Fetching 2026/05',
            gamesParsed: 42,
            pct: 50,
          },
        },
      }),
    );

    const sampleStats = computeWrappedStats({ year: 2026, timeZone: 'UTC', games: [makeGame()] });
    latestWorker!.onmessage?.(
      new MessageEvent<WorkerResponseMessage>('message', {
        data: {
          type: 'RESULT',
          requestId: req.requestId,
          result: { stats: sampleStats, opponents: [], warnings: [] },
        },
      }),
    );

    const res = await promise;
    expect(res.stats.totalGames).toBe(1);
    expect(progressEvents).toHaveLength(1);
    expect(progressEvents[0].gamesParsed).toBe(42);
    expect(terminateMock).toHaveBeenCalledTimes(1);

    // Test ERROR & CANCEL via mocked Worker
    const errTask = aggregateGamesInWorker(
      { year: 2026, timeZone: 'UTC', games: [] },
      undefined,
      true,
    );
    const errReq = postedMessages[1];
    latestWorker!.onmessage?.(
      new MessageEvent<WorkerResponseMessage>('message', {
        data: {
          type: 'ERROR',
          requestId: errReq.requestId,
          error: { code: 'NO_GAMES', message: 'Empty games' },
        },
      }),
    );
    await expect(errTask.promise).rejects.toMatchObject({ code: 'NO_GAMES' });

    const cancelTask = aggregateGamesInWorker(
      { year: 2026, timeZone: 'UTC', games: [] },
      undefined,
      true,
    );
    expect(postedMessages).toHaveLength(3);
    const cancelAssertion = expect(cancelTask.promise).rejects.toMatchObject({ code: 'ABORTED' });
    cancelTask.cancel();
    expect(terminateMock).toHaveBeenCalledTimes(3);
    expect(postedMessages).toHaveLength(3);
    await cancelAssertion;
  });
});
