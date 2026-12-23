import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchChessComGames } from '../src/data/chessComClient.js';
import { fetchLichessGames } from '../src/data/lichessClient.js';
import { GAMBIT_OPENING_FAMILIES, normalizeOpening } from '../src/engine/openingNormalizer.js';
import {
  countPgnMoves,
  extractPgnClockSummary,
  extractPgnTag,
  extractSanMoves,
  parseClockStringToSeconds,
  parsePgnTimestampStart,
  parseTimeControl,
} from '../src/engine/pgnParser.js';
import { ApiClientError } from '../src/types/index.js';
import { fetchWithRetry } from '../src/utils/retry.js';
import { getYearDateRangeMs } from '../src/utils/timezone.js';

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function makeLongPgn(wholeMoves: number, opts?: { timeControl?: string; inc?: number }): string {
  const tc = opts?.timeControl ?? '180+2';
  const inc = opts?.inc ?? 2;
  let wClk = 180;
  let bClk = 180;
  const parts: string[] = [
    '[Event "Live Chess"]',
    '[UTCDate "2026.05.10"]',
    '[UTCTime "14:00:00"]',
    `[TimeControl "${tc}"]`,
    '',
  ];

  for (let m = 1; m <= wholeMoves; m++) {
    // Opening (moves 1..10): White spends 2s net/move; Endgame (30+): White spends 5s net/move
    const spend = m === 1 ? 0 : m <= 10 ? 2 : m >= 30 ? 5 : 3;
    wClk = Math.max(1, wClk + (m === 1 ? 0 : inc) - spend);
    bClk = Math.max(1, bClk + (m === 1 ? 0 : inc) - 2);
    const wMove = m % 2 === 1 ? 'Nf3' : 'Ng1';
    const bMove = m % 2 === 1 ? 'Nf6' : 'Ng8';
    const fmt = (s: number) => {
      const mm = Math.floor(s / 60);
      const ss = (s % 60).toFixed(1).padStart(4, '0');
      return `0:${String(mm).padStart(2, '0')}:${ss}`;
    };
    parts.push(`${m}. ${wMove} {[%clk ${fmt(wClk)}]} ${m}... ${bMove} {[%clk ${fmt(bClk)}]}`);
  }
  parts.push('1-0');
  return parts.join('\n');
}

describe('M2 Retry Utility (fetchWithRetry)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('retries HTTP 429 with exponential backoff and deterministic jitter', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(new Response('rate limited', { status: 429 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200));

    vi.stubGlobal('fetch', fetchMock);

    const delays: number[] = [];
    const res = await fetchWithRetry('https://example.test/api', undefined, {
      maxRetries: 3,
      baseDelayMs: 600,
      randomFn: () => 0.5,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // attempt 0: 600 * 1 + 0.5 * 300 = 750; attempt 1: 600 * 2 + 0.5 * 300 = 1350
    expect(delays).toEqual([750, 1350]);
  });

  it('honors Retry-After numeric header and caps delay at 30,000ms', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response('slow down', { status: 429, headers: { 'Retry-After': '2' } }),
      )
      .mockResolvedValueOnce(
        new Response('slow down', { status: 429, headers: { 'Retry-After': '120' } }),
      )
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200));

    vi.stubGlobal('fetch', fetchMock);

    const delays: number[] = [];
    const res = await fetchWithRetry('https://example.test/api', undefined, {
      maxRetries: 3,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });

    expect(res.status).toBe(200);
    expect(delays).toEqual([2000, 30_000]);
  });

  it('returns 429 after exhausting maxRetries and rejects immediately on AbortSignal', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response('429', { status: 429 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchWithRetry('https://example.test/api', undefined, {
      maxRetries: 1,
      sleepFn: async () => {},
    });
    expect(res.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchWithRetry('https://example.test/api', { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });

    const midController = new AbortController();
    fetchMock.mockResolvedValueOnce(new Response('429', { status: 429 }));
    await expect(
      fetchWithRetry(
        'https://example.test/api',
        { signal: midController.signal },
        {
          sleepFn: async () => {
            midController.abort();
            await new Promise((r) => setTimeout(r, 50));
          },
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('retries transient 502/503/504 responses and parses HTTP-date Retry-After headers', async () => {
    const fixedNow = Date.UTC(2026, 5, 1, 12, 0, 0);
    const retryDateHeader = new Date(fixedNow + 4000).toUTCString();

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }))
      .mockResolvedValueOnce(
        new Response('unavailable', {
          status: 503,
          headers: { 'Retry-After': retryDateHeader },
        }),
      )
      .mockResolvedValueOnce(new Response('timeout', { status: 504 }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }, 200));

    vi.stubGlobal('fetch', fetchMock);

    const delays: number[] = [];
    const res = await fetchWithRetry('https://example.test/transient', undefined, {
      maxRetries: 3,
      baseDelayMs: 500,
      randomFn: () => 0,
      nowFn: () => fixedNow,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(delays).toEqual([500, 4000, 2000]);
  });
});

describe('M2 PGN Parser & Bug Fix #1', () => {
  it('extracts PGN tags, timestamps, time controls, and clock strings', () => {
    const pgn = `[Event "Live Chess"]
[UTCDate "2026.07.04"]
[UTCTime "23:15:30"]
[TimeControl "180+2"]
[Opening "Queen's Gambit Declined"]

1. d4 {[%clk 0:03:00]} 1... d5 {[%clk 0:03:00]} 1-0`;

    expect(extractPgnTag(pgn, 'Opening')).toBe("Queen's Gambit Declined");
    expect(extractPgnTag(pgn, 'Missing')).toBe('');
    expect(parsePgnTimestampStart(pgn, 999)).toBe(Date.UTC(2026, 6, 4, 23, 15, 30));
    expect(parsePgnTimestampStart('[UTCDate "bad"]', 12345)).toBe(12345);

    expect(parseTimeControl('1/86400')).toEqual({ baseSeconds: null, incrementSeconds: 0 });
    expect(parseTimeControl('180+2')).toEqual({ baseSeconds: 180, incrementSeconds: 2 });
    expect(parseTimeControl('600')).toEqual({ baseSeconds: 600, incrementSeconds: 0 });

    expect(parseClockStringToSeconds('0:00:00.4')).toBe(0.4);
    expect(parseClockStringToSeconds('0:02:59.9')).toBe(179.9);
    expect(parseClockStringToSeconds('2:59')).toBe(179);
    expect(parseClockStringToSeconds('invalid')).toBeNull();
  });

  it('Bug Fix #1: prevents move doubling on Chess.com {[%clk]} + 1... Black continuations', () => {
    const chessComPgn = `[Event "Live Chess"]
[Site "Chess.com"]
[TimeControl "180+0"]

1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:59.5]} 2. Nf3 {[%clk 0:02:58.1]} 2... Nc6 {[%clk 0:02:57.9]} 3. Bb5 {[%clk 0:02:55.0]} 3... a6 {[%clk 0:02:54.2]} (3... Nf6 {side variation 4. O-O (4. d3 d6) 4... Nxe4}) 4. Ba4 {[%clk 0:02:53.0]} 1-0`;

    expect(countPgnMoves(chessComPgn)).toBe(4);
    expect(extractSanMoves(chessComPgn)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4']);

    // Variation [%clk] values must NOT leak into main-line clock summary
    const varSummary = extractPgnClockSummary(chessComPgn, 'black');
    expect(varSummary.oppLastClockSec).toBe(173);
    expect(varSummary.myLastClockSec).toBe(174.2);

    // Fallback when move numbers are omitted
    expect(countPgnMoves('e4 e5 Nf3 Nc6 Bb5')).toBe(3);
  });

  it('extracts ply-aligned clock summary with opening and endgame pace', () => {
    const pgn = makeLongPgn(35, { timeControl: '180+2', inc: 2 });
    const summary = extractPgnClockSummary(pgn, 'white');

    expect(summary.baseSeconds).toBe(180);
    expect(summary.incrementSeconds).toBe(2);
    expect(summary.openingMoveSamples).toBe(9);
    expect(summary.openingAvgSecPerMove).toBeCloseTo(2, 1);
    expect(summary.endgameMoveSamples).toBe(6); // plies index 29..34 -> 6 moves
    expect(summary.endgameAvgSecPerMove).toBeCloseTo(5, 1);
    expect(summary.myLastClockSec).not.toBeNull();
    expect(summary.oppLastClockSec).not.toBeNull();
  });
});

describe('M2 Opening Normalizer', () => {
  it('exposes all 8 gambits and prioritizes gambits before broad parent families', () => {
    expect(GAMBIT_OPENING_FAMILIES.size).toBe(8);
    expect(normalizeOpening('Sicilian Defense: Smith-Morra Gambit')).toBe('Smith-Morra Gambit');
    expect(normalizeOpening("Petrov's Defense: Stafford Gambit")).toBe('Stafford Gambit');
    expect(normalizeOpening('Italian Game: Evans Gambit')).toBe('Evans Gambit');
    expect(normalizeOpening('Vienna Game: Vienna Gambit')).toBe('Vienna Gambit');
    expect(normalizeOpening("King's Gambit Accepted")).toBe("King's Gambit");
    expect(normalizeOpening('Englund Gambit Complex')).toBe('Englund Gambit');
    expect(normalizeOpening('Benko Gambit: Accepted')).toBe('Benko Gambit');
    expect(normalizeOpening('Center Game: Danish Gambit')).toBe('Danish Gambit');
  });

  it('normalizes via ecoUrl, ECO code fallback, Unclassified fallback, and malformed % sequences', () => {
    expect(normalizeOpening('', 'https://www.chess.com/openings/London-System-2...d5-3.Bf4')).toBe(
      'London System',
    );
    expect(() =>
      normalizeOpening('', 'https://www.chess.com/openings/%E0%A4%A-Sicilian-Defense'),
    ).not.toThrow();
    expect(normalizeOpening('', 'https://www.chess.com/openings/%E0%A4%A-Sicilian-Defense')).toBe(
      'Sicilian Defense',
    );
    expect(normalizeOpening('', '', 'C34')).toBe("King's Gambit");
    expect(normalizeOpening('', '', 'B90')).toBe('Sicilian Defense');
    expect(normalizeOpening('', '', 'C65')).toBe('Ruy Lopez');
    expect(normalizeOpening('Mystery Attack Something Extra: Line 1')).toBe(
      'Mystery Attack Something',
    );
    expect(normalizeOpening('', '', '')).toBe('Unclassified');
  });
});

describe('M2 Chess.com PubAPI Client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws NOT_FOUND on 404 player and handles empty 0-game years gracefully', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);

    let caught: unknown;
    try {
      await fetchChessComGames('missing_user', 2026);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiClientError);
    expect(caught).toMatchObject({
      name: 'ApiClientError',
      code: 'NOT_FOUND',
      status: 404,
      platform: 'chesscom',
    });

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ username: 'ZeroGames' }))
      .mockResolvedValueOnce(
        jsonResponse({ archives: ['https://api.chess.com/pub/player/zerogames/games/2024/05'] }),
      );

    const emptyRes = await fetchChessComGames('@ZeroGames', 2026);
    expect(emptyRes.games).toEqual([]);
    expect(emptyRes.truncated).toBe(false);
    expect(emptyRes.warnings.length).toBeGreaterThan(0);
  });

  it('uses concurrency=3, includes Dec/Jan boundary archives, skips 404 monthly, filters options, and enforces Bug Fix #3', async () => {
    const profileUrl = 'https://api.chess.com/pub/player/hikaru';
    const archivesUrl = 'https://api.chess.com/pub/player/hikaru/games/archives';
    const archives = [
      'https://api.chess.com/pub/player/hikaru/games/2025/11', // excluded
      'https://api.chess.com/pub/player/hikaru/games/2025/12', // boundary included
      'https://api.chess.com/pub/player/hikaru/games/2026/01',
      'https://api.chess.com/pub/player/hikaru/games/2026/02', // will 404 -> skipped with warning
      'https://api.chess.com/pub/player/hikaru/games/2026/03',
      'https://api.chess.com/pub/player/hikaru/games/2026/04',
      'https://api.chess.com/pub/player/hikaru/games/2027/01', // boundary included
      'https://api.chess.com/pub/player/hikaru/games/2027/02', // excluded
    ];

    const pgnFlagWin = `[UTCDate "2026.01.10"]
[UTCTime "12:00:00"]
[TimeControl "60+0"]
[Opening "Vienna Game: Vienna Gambit"]
1. e4 {[%clk 0:00:15.2]} 1... e5 {[%clk 0:00:14.0]} 2. Nc3 {[%clk 0:00:08.5]} 2... Nf6 {[%clk 0:00:02.1]} 1-0`;

    const pgnDisconnectNotFlag = `[UTCDate "2026.03.01"]
[UTCTime "12:00:00"]
[TimeControl "180+0"]
1. e4 {[%clk 0:00:04.0]} 1... e5 {[%clk 0:01:45.0]} 2. Nf3 {[%clk 0:00:03.0]} 2... Nc6 {[%clk 0:01:40.0]} 1-0`;

    const pgnDailyTimeout = `[UTCDate "2026.04.01"]
[UTCTime "12:00:00"]
[TimeControl "1/86400"]
1. d4 {[%clk 23:00:00]} 1... d5 {[%clk 0:00:01]} 2. c4 {[%clk 22:00:00]} 2... c6 {[%clk 0:00:01]} 1-0`;

    let inFlight = 0;
    let maxInFlight = 0;
    const requestedUrls: string[] = [];

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url === profileUrl) {
        return jsonResponse({ username: 'Hikaru', title: 'GM' });
      }
      if (url === archivesUrl) {
        return jsonResponse({ archives });
      }

      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight--;

      if (url.endsWith('/2025/12')) {
        return jsonResponse({
          games: [
            {
              url: 'https://chess.com/game/dec',
              end_time: Math.floor(Date.UTC(2025, 11, 31, 23, 55, 0) / 1000),
              rated: true,
              time_class: 'bullet',
              rules: 'chess',
              pgn: pgnFlagWin,
              white: { username: 'hikaru', rating: 3100, result: 'win' },
              black: { username: 'opp1', rating: 3000, result: 'timeout' },
            },
            // Variant excluded by default
            {
              url: 'https://chess.com/game/variant',
              end_time: Math.floor(Date.UTC(2025, 11, 31, 23, 58, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess960',
              pgn: pgnFlagWin,
              white: { username: 'hikaru', rating: 2500, result: 'win' },
              black: { username: 'opp1', rating: 2500, result: 'checkmated' },
            },
          ],
        });
      }
      if (url.endsWith('/2026/01')) {
        return jsonResponse({
          games: [
            // Unrated excluded when includeUnrated: false
            {
              url: 'https://chess.com/game/unrated',
              end_time: Math.floor(Date.UTC(2026, 0, 10, 12, 0, 0) / 1000),
              rated: false,
              time_class: 'blitz',
              rules: 'chess',
              pgn: pgnFlagWin,
              white: { username: 'hikaru', rating: 3100, result: 'win' },
              black: { username: 'opp2', rating: 2900, result: 'resigned' },
            },
            // Aborted (< 2 moves) excluded
            {
              url: 'https://chess.com/game/aborted',
              end_time: Math.floor(Date.UTC(2026, 0, 11, 12, 0, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: '1. e4 {[%clk 0:03:00]} 1... e5 {[%clk 0:03:00]} *',
              white: { username: 'hikaru', rating: 3100, result: 'abandoned' },
              black: { username: 'opp2', rating: 2900, result: 'abandoned' },
            },
          ],
        });
      }
      if (url.endsWith('/2026/02')) {
        return new Response('not found', { status: 404 });
      }
      if (url.endsWith('/2026/03')) {
        return jsonResponse({
          games: [
            {
              url: 'https://chess.com/game/disconnect',
              end_time: Math.floor(Date.UTC(2026, 2, 1, 12, 5, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: pgnDisconnectNotFlag,
              white: { username: 'hikaru', rating: 3110, result: 'win' },
              black: { username: 'opp3', rating: 2900, result: 'timeout' },
            },
          ],
        });
      }
      if (url.endsWith('/2026/04')) {
        return jsonResponse({
          games: [
            {
              url: 'https://chess.com/game/daily',
              end_time: Math.floor(Date.UTC(2026, 3, 1, 12, 5, 0) / 1000),
              rated: true,
              time_class: 'daily',
              rules: 'chess',
              pgn: pgnDailyTimeout,
              white: { username: 'hikaru', rating: 2400, result: 'win' },
              black: { username: 'opp4', rating: 2300, result: 'timeout' },
            },
          ],
        });
      }
      if (url.endsWith('/2027/01')) {
        return jsonResponse({ games: [] });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchChessComGames('Hikaru', 2026, {
      includeUnrated: false,
      timeZone: 'Asia/Tokyo',
    });

    expect(maxInFlight).toBe(3);
    expect(requestedUrls.some((u) => u.endsWith('/2025/11'))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith('/2027/02'))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith('/2025/12'))).toBe(true);
    expect(requestedUrls.some((u) => u.endsWith('/2027/01'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('2026/02'))).toBe(true);

    expect(result.games).toHaveLength(3);

    const flagGame = result.games.find((g) => g.url.endsWith('/dec'))!;
    expect(flagGame.isFlagWin).toBe(true);
    expect(flagGame.moves).toBe(2);
    expect(flagGame.opening).toBe('Vienna Gambit');

    const disconnectGame = result.games.find((g) => g.url.endsWith('/disconnect'))!;
    expect(disconnectGame.isTimeout).toBe(true);
    expect(disconnectGame.isFlagWin).toBe(false);

    const dailyGame = result.games.find((g) => g.url.endsWith('/daily'))!;
    expect(dailyGame.isTimeout).toBe(true);
    expect(dailyGame.isFlagWin).toBe(false);
  });

  it('truncates cleanly at default 10,000 game cap', async () => {
    const rawGames = Array.from({ length: 10_005 }, (_, i) => ({
      url: `https://chess.com/game/${i}`,
      end_time: 1_770_000_000 + i,
      rated: true,
      time_class: 'bullet',
      rules: 'chess',
      pgn: '1. e4 e5 2. Nf3 Nc6 1-0',
      white: { username: 'grinder', rating: 1500, result: 'win' },
      black: { username: `opp${i}`, rating: 1500, result: 'resigned' },
    }));

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ username: 'grinder' }))
      .mockResolvedValueOnce(
        jsonResponse({ archives: ['https://api.chess.com/pub/player/grinder/games/2026/01'] }),
      )
      .mockResolvedValueOnce(jsonResponse({ games: rawGames }));

    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchChessComGames('grinder', 2026);
    expect(result.games).toHaveLength(10_000);
    expect(result.truncated).toBe(true);
    expect(result.truncationLimit).toBe(10_000);
  });

  it('validates archiveUrl origin, drops non-https avatars, filters target year before maxGames, and halts extra archives after truncation', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith('/pub/player/guarded')) {
        return jsonResponse({
          username: 'guarded',
          avatar: 'http://images.chesscomfiles.com/insecure.png',
        });
      }
      if (url.endsWith('/games/archives')) {
        return jsonResponse({
          archives: [
            'https://evil.example/pub/player/guarded/games/2026/01',
            'http://api.chess.com/pub/player/guarded/games/2026/01',
            'https://api.chess.com/pub/player/guarded/games/2025/12',
            'https://api.chess.com/pub/player/guarded/games/2026/01',
            'https://api.chess.com/pub/player/guarded/games/2026/02',
            'https://api.chess.com/pub/player/guarded/games/2026/03',
            'https://api.chess.com/pub/player/guarded/games/2026/04',
            'https://api.chess.com/pub/player/guarded/games/2026/05',
          ],
        });
      }
      if (url.endsWith('/2025/12')) {
        // 5 games from Dec 10, 2025 -> should NOT consume maxGames=2 budget for 2026
        return jsonResponse({
          games: Array.from({ length: 5 }, (_, i) => ({
            url: `https://chess.com/game/prev-${i}`,
            end_time: Math.floor(Date.UTC(2025, 11, 10, 12, i, 0) / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: '1. e4 e5 2. Nf3 Nc6 1-0',
            white: { username: 'guarded', rating: 1500, result: 'win' },
            black: { username: `opp${i}`, rating: 1500, result: 'resigned' },
          })),
        });
      }
      if (url.endsWith('/2026/01')) {
        return jsonResponse({
          games: Array.from({ length: 3 }, (_, i) => ({
            url: `https://chess.com/game/jan-${i}`,
            end_time: Math.floor(Date.UTC(2026, 0, 15, 12, i, 0) / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: '1. e4 e5 2. Nf3 Nc6 1-0',
            white: { username: 'guarded', rating: 1500, result: 'win' },
            black: { username: `opp${i}`, rating: 1500, result: 'resigned' },
          })),
        });
      }
      return jsonResponse({ games: [] });
    });

    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchChessComGames('guarded', 2026, { maxGames: 2, timeZone: 'UTC' });
    expect(res.profile.avatarUrl).toBeUndefined();
    expect(requestedUrls.some((u) => u.includes('evil.example'))).toBe(false);
    expect(requestedUrls.some((u) => u.startsWith('http://'))).toBe(false);
    expect(requestedUrls.some((u) => u.endsWith('/2026/05'))).toBe(false);
    expect(res.games).toHaveLength(2);
    expect(res.truncated).toBe(true);
  });
});

describe('M2 Lichess NDJSON Streaming Client', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws NOT_FOUND on 404 user and omits max=2500 with +-24h TZ padding', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchLichessGames('nobody', 2026)).rejects.toMatchObject({
      name: 'ApiClientError',
      code: 'NOT_FOUND',
      status: 404,
      platform: 'lichess',
    });

    const requestedUrls: string[] = [];
    fetchMock.mockImplementation(async (input) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/user/')) {
        return jsonResponse({ id: 'drnykterstein', username: 'DrNykterstein' });
      }
      return new Response('', { status: 200 });
    });

    const tz = 'America/New_York';
    const { startMs, endMs } = getYearDateRangeMs(2026, tz);
    const res = await fetchLichessGames('DrNykterstein', 2026, { timeZone: tz });
    expect(res.games).toEqual([]);

    const streamUrl = requestedUrls.find((u) => u.includes('/api/games/user/'))!;
    expect(streamUrl).toContain(`since=${startMs - 86_400_000}`);
    expect(streamUrl).toContain(`until=${endMs + 86_400_000}`);
    expect(streamUrl).toContain('opening=true&clocks=true&moves=true');
    expect(streamUrl).not.toContain('max=2500');
  });

  it('streams split NDJSON chunks, converts centisecond clocks, enforces Bug Fix #3, and cancels reader on cap', async () => {
    const g1 = JSON.stringify({
      id: 'g1',
      rated: true,
      variant: 'standard',
      speed: 'blitz',
      createdAt: Date.UTC(2026, 4, 1, 10, 0, 0),
      lastMoveAt: Date.UTC(2026, 4, 1, 10, 4, 0),
      status: 'outoftime',
      winner: 'white',
      players: {
        white: { user: { id: 'hero', name: 'Hero' }, rating: 1900 },
        black: { user: { id: 'villain', name: 'Villain' }, rating: 1890 },
      },
      opening: { eco: 'B21', name: 'Sicilian Defense: Smith-Morra Gambit' },
      moves: 'e4 c5 d4 cxd4',
      clocks: [18000, 18000, 17500, 820], // Opp last clock = 8.2s <= 10s
      clock: { initial: 180, increment: 0 },
    });

    const g2 = JSON.stringify({
      id: 'g2',
      rated: true,
      variant: 'standard',
      speed: 'blitz',
      createdAt: Date.UTC(2026, 4, 2, 10, 0, 0),
      lastMoveAt: Date.UTC(2026, 4, 2, 10, 4, 0),
      status: 'outoftime',
      winner: 'white',
      players: {
        white: { user: { id: 'hero', name: 'Hero' }, rating: 1910 },
        black: { user: { id: 'dc', name: 'DC' }, rating: 1900 },
      },
      opening: { eco: 'C50', name: 'Italian Game' },
      moves: 'e4 e5 Nf3 Nc6',
      clocks: [18000, 18000, 500, 12000], // Opp last clock = 120s > 10s -> NOT flag win
      clock: { initial: 180, increment: 0 },
    });

    const g3 = JSON.stringify({
      id: 'g3',
      rated: true,
      variant: 'standard',
      speed: 'correspondence',
      createdAt: Date.UTC(2026, 4, 3, 10, 0, 0),
      lastMoveAt: Date.UTC(2026, 4, 5, 10, 0, 0),
      status: 'outoftime',
      winner: 'white',
      players: {
        white: { user: { id: 'hero', name: 'Hero' }, rating: 1920 },
        black: { user: { id: 'corropp', name: 'CorrOpp' }, rating: 1910 },
      },
      opening: { eco: 'C20', name: "King's Pawn Game" },
      moves: 'e4 e5 Nf3 Nc6',
      clocks: [100000, 100000, 99000, 100],
      clock: { initial: 86400, increment: 0 },
    });

    const fullNdjson = `${g1}\n${g2}\n${g3}`; // No trailing newline -> tests final flush!
    const encoder = new TextEncoder();
    const split1 = Math.floor(g1.length / 2);
    const split2 = g1.length + 1 + Math.floor(g2.length / 2);

    const chunks = [
      encoder.encode(fullNdjson.slice(0, split1)),
      encoder.encode(fullNdjson.slice(split1, split2)),
      encoder.encode(fullNdjson.slice(split2)),
    ];

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
        }
        controller.close();
      },
    });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ id: 'hero', username: 'Hero' }))
      .mockResolvedValueOnce(new Response(stream, { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchLichessGames('Hero', 2026);
    expect(res.truncated).toBe(false);
    expect(res.games).toHaveLength(3);

    expect(res.games[0].opening).toBe('Smith-Morra Gambit');
    expect(res.games[0].clock?.oppLastClockSec).toBe(8.2);
    expect(res.games[0].clock?.myLastClockSec).toBe(175);
    expect(res.games[0].isFlagWin).toBe(true);

    expect(res.games[1].isTimeout).toBe(true);
    expect(res.games[1].isFlagWin).toBe(false);

    expect(res.games[2].timeClass).toBe('daily');
    expect(res.games[2].isFlagWin).toBe(false);

    // Now test maxGames truncation + reader.cancel()
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    let readCount = 0;
    const mockReader = {
      read: vi.fn(async () => {
        readCount++;
        if (readCount === 1) {
          return { done: false, value: encoder.encode(`${g1}\n${g2}\n`) };
        }
        if (readCount === 2) {
          return { done: false, value: encoder.encode(`${g3}\n`) };
        }
        return { done: true, value: undefined };
      }),
      cancel: cancelSpy,
    };

    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'hero', username: 'Hero' }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { getReader: () => mockReader },
      } as unknown as Response);

    const capped = await fetchLichessGames('Hero', 2026, { maxGames: 2 });
    expect(capped.games).toHaveLength(2);
    expect(capped.truncated).toBe(true);
    expect(capped.truncationLimit).toBe(2);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it('filters variants/unrated/aborted games and falls back to res.text() when body is absent', async () => {
    const standardGame = JSON.stringify({
      id: 'std1',
      rated: false,
      variant: 'standard',
      speed: 'rapid',
      createdAt: Date.UTC(2026, 5, 1, 10, 0, 0),
      lastMoveAt: Date.UTC(2026, 5, 1, 10, 10, 0),
      status: 'mate',
      winner: 'black',
      players: {
        white: { user: { id: 'opp', name: 'Opp' }, rating: 1700 },
        black: { user: { id: 'hero', name: 'Hero' }, rating: 1720 },
      },
      opening: { eco: 'C50', name: 'Italian Game' },
      moves: 'e4 e5 Nf3 Nc6',
      clocks: [60000, 60000, 59000, 58000],
      clock: { initial: 600, increment: 0 },
    });
    const variantGame = JSON.stringify({
      id: 'var1',
      rated: true,
      variant: 'chess960',
      speed: 'blitz',
      createdAt: Date.UTC(2026, 5, 2, 10, 0, 0),
      lastMoveAt: Date.UTC(2026, 5, 2, 10, 5, 0),
      status: 'resign',
      winner: 'white',
      players: {
        white: { user: { id: 'hero', name: 'Hero' }, rating: 1750 },
        black: { user: { id: 'opp', name: 'Opp' }, rating: 1740 },
      },
      moves: 'd4 d5 c4 c6',
    });
    const abortedGame = JSON.stringify({
      id: 'ab1',
      rated: true,
      variant: 'standard',
      speed: 'blitz',
      createdAt: Date.UTC(2026, 5, 3, 10, 0, 0),
      lastMoveAt: Date.UTC(2026, 5, 3, 10, 0, 10),
      status: 'aborted',
      players: {
        white: { user: { id: 'hero', name: 'Hero' }, rating: 1750 },
        black: { user: { id: 'opp', name: 'Opp' }, rating: 1740 },
      },
      moves: 'e4',
    });

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ id: 'hero', username: 'Hero' }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: null,
        text: async () => `${standardGame}\n${variantGame}\n${abortedGame}\n`,
      } as unknown as Response);

    vi.stubGlobal('fetch', fetchMock);

    const filteredOut = await fetchLichessGames('Hero', 2026, { includeUnrated: false });
    expect(filteredOut.games).toHaveLength(0);

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ id: 'hero', username: 'Hero' }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: null,
        text: async () => `${standardGame}\n${variantGame}\n${abortedGame}\n`,
      } as unknown as Response);

    const allIncluded = await fetchLichessGames('Hero', 2026, {
      includeUnrated: true,
      includeVariants: true,
      includeAborted: true,
    });
    expect(allIncluded.games).toHaveLength(3);
  });
});
