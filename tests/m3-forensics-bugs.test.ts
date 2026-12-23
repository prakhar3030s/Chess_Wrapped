import { describe, expect, it, vi } from 'vitest';
import { buildCacheKey, readCachedSummary, writeCachedSummary } from '../src/data/cache';
import { classifyArchetype, type ArchetypeInput } from '../src/engine/archetypes';
import { applySanPly, createInitialSquares, isKingInCheck } from '../src/engine/chessBoardCore';
import { computeWrappedStats, computeWrappedStatsWithOpponents } from '../src/engine/forensics';
import {
  buildCalendarHeatmap,
  buildCalendarHeatmapFromParts,
  isLeapYear,
} from '../src/engine/heatmap';
import * as rivalryEngine from '../src/engine/rivalry';
import {
  computeRivalryComparison,
  extractOpponentRecords,
  findHeadToHead,
  findMutualOpponents,
} from '../src/engine/rivalry';
import { aggregateViralCounters, analyzeGameSan, analyzeSanMoves } from '../src/engine/sanAnalyzer';
import type { GameClockSummary, NormalizedGame } from '../src/types';
import { SoundEngine } from '../src/utils/sfx';
import * as timezoneUtils from '../src/utils/timezone';
import { runWrappedInWorker } from '../src/workers/workerClient';

function makeClock(overrides: Partial<GameClockSummary> = {}): GameClockSummary {
  return {
    baseSeconds: 180,
    incrementSeconds: 0,
    myLastClockSec: 30,
    oppLastClockSec: 30,
    minRemainingClockSec: 30,
    openingAvgSecPerMove: 3,
    openingMoveSamples: 5,
    endgameAvgSecPerMove: null,
    endgameMoveSamples: 0,
    ...overrides,
  };
}

let idSeq = 1;
function makeGame(overrides: Partial<NormalizedGame> = {}): NormalizedGame {
  const id = overrides.id ?? `g-${idSeq++}`;
  const ts = overrides.timestamp ?? Date.UTC(2026, 5, 15, 14, 0, 0);
  return {
    id,
    platform: 'chesscom',
    timestamp: ts,
    startTimestamp: overrides.startTimestamp ?? ts - 180_000,
    timeClass: 'blitz',
    rated: true,
    variant: 'standard',
    myColor: 'white',
    myRating: 1500,
    oppRating: 1500,
    oppName: 'OpponentA',
    outcome: 'win',
    termination: 'normal',
    isTimeout: false,
    isFlagWin: false,
    moves: 30,
    sanMoves: [],
    opening: 'Sicilian Defense',
    rawOpening: 'Sicilian Defense',
    url: `https://example.com/${id}`,
    ...overrides,
  };
}

function makeBaseArchetypeInput(overrides: Partial<ArchetypeInput> = {}): ArchetypeInput {
  return {
    totalGames: 100,
    winRate: 50,
    avgMoves: 35,
    timeSplit: { bullet: 10, blitz: 70, rapid: 20, daily: 0 },
    dayWinRate: 52,
    midnightGames: 0,
    midnightWinRate: null,
    worstTilt: {
      losses: 2,
      minutes: 10,
      dateStr: 'Jun 15 • 2:00 PM',
      eloDrop: 16,
      startTimestamp: 1000,
      endTimestamp: 2000,
    },
    oneMoreGamePct: 20,
    flagWins: 2,
    flagPct: 4,
    gambitShare: 0.05,
    top2Share: 0.3,
    topOpeningName: 'Sicilian Defense',
    giantKiller: null,
    weekendPct: 25,
    ...overrides,
  };
}

describe('M3: Local-TZ year filtering & zero-game / all-unrated safe defaults', () => {
  it('filters games strictly to local timezone year and returns zero-game defaults', () => {
    // 2026-01-01T02:00:00Z is 2025-12-31 21:00 in America/New_York (UTC-5)
    // 2026-12-31T23:30:00Z is 2027-01-01 05:00 in Asia/Kolkata (UTC+5:30)
    const boundaryBefore = makeGame({
      id: 'b-before',
      timestamp: Date.UTC(2026, 0, 1, 2, 0, 0),
    });
    const boundaryInside = makeGame({
      id: 'b-inside',
      timestamp: Date.UTC(2026, 0, 1, 6, 0, 0),
    });
    const boundaryAfter = makeGame({
      id: 'b-after',
      timestamp: Date.UTC(2026, 11, 31, 23, 30, 0),
    });

    const nyStats = computeWrappedStats({
      chessComHandle: 'TestUser',
      year: 2026,
      timeZone: 'America/New_York',
      games: [boundaryBefore, boundaryInside, boundaryAfter],
    });
    // In NY: boundaryBefore is 2025; boundaryInside is Jan 1 2026; boundaryAfter is Dec 31 18:30 2026
    expect(nyStats.totalGames).toBe(2);
    expect(nyStats.heatmapDays.reduce((a, b) => a + b, 0)).toBe(2);
    expect(nyStats.monthlyCounts.reduce((a, b) => a + b, 0)).toBe(2);

    const istStats = computeWrappedStats({
      chessComHandle: 'TestUser',
      year: 2026,
      timeZone: 'Asia/Kolkata',
      games: [boundaryBefore, boundaryInside, boundaryAfter],
    });
    // In IST: boundaryBefore is Jan 1 07:30 2026; boundaryInside is Jan 1 11:30 2026; boundaryAfter is Jan 1 2027
    expect(istStats.totalGames).toBe(2);

    const emptyStats = computeWrappedStats({
      chessComHandle: '@ZeroPlayer',
      year: 2026,
      timeZone: 'UTC',
      games: [makeGame({ timestamp: Date.UTC(2025, 6, 1) })],
    });
    expect(emptyStats.totalGames).toBe(0);
    expect(emptyStats.winRate).toBe(0);
    expect(emptyStats.hoursPlayed).toBe(0);
    expect(emptyStats.timeSplit).toEqual({ bullet: 0, blitz: 0, rapid: 0, daily: 0 });
    expect(emptyStats.primaryPlatformSpeed).toBe('chesscom:blitz');
    expect(emptyStats.peakRating).toBe(0);
    expect(emptyStats.eloDelta).toBe(0);
    expect(emptyStats.midnightStatus).toBe('no_midnight_games');
    expect(emptyStats.midnightStatusLabel).toBe('0 games after midnight');
    expect(emptyStats.dayWinRate).toBeNull();
    expect(emptyStats.midnightWinRate).toBeNull();
    expect(emptyStats.bestHeater).toBeNull();
    expect(emptyStats.worstTilt.losses).toBe(0);
    expect(emptyStats.nemesis).toBeNull();
    expect(emptyStats.favoriteVictim).toBeNull();
    expect(emptyStats.mostLethal).toBeNull();
    expect(emptyStats.cursedHabit).toBeNull();
    expect(emptyStats.archetype.id).toBe('weekend_warrior');
  });

  it('handles all-unrated games (myRating === 0) safely', () => {
    const games = [
      makeGame({ platform: 'lichess', timeClass: 'rapid', myRating: 0, oppRating: 0 }),
      makeGame({
        platform: 'lichess',
        timeClass: 'rapid',
        myRating: 0,
        oppRating: 0,
        outcome: 'loss',
      }),
    ];
    const stats = computeWrappedStats({
      lichessHandle: 'CasualLichess',
      year: 2026,
      timeZone: 'UTC',
      games,
    });
    expect(stats.totalGames).toBe(2);
    expect(stats.peakRating).toBe(0);
    expect(stats.eloDelta).toBe(0);
    expect(stats.primaryPlatformSpeed).toBe('lichess:rapid');
    expect(stats.peakPlatform).toBe('lichess');
    expect(stats.peakFormat).toBe('Rapid');
  });
});

describe('M3: Bug Fix #2 (Per-platform/speed ELO & platform-tagged peak)', () => {
  it('separates Chess.com and Lichess ratings, computes eloDelta on primary bucket, and tags peakRating', () => {
    const games = [
      // 3 Chess.com blitz games: 1400 -> 1410 -> 1435 (+35 delta)
      makeGame({
        platform: 'chesscom',
        timeClass: 'blitz',
        myRating: 1400,
        timestamp: Date.UTC(2026, 1, 1, 12, 0),
        url: 'https://chess.com/1',
      }),
      makeGame({
        platform: 'chesscom',
        timeClass: 'blitz',
        myRating: 1410,
        timestamp: Date.UTC(2026, 1, 2, 12, 0),
        url: 'https://chess.com/2',
      }),
      makeGame({
        platform: 'chesscom',
        timeClass: 'blitz',
        myRating: 1435,
        timestamp: Date.UTC(2026, 1, 3, 12, 0),
        url: 'https://chess.com/3',
      }),
      // 2 Lichess rapid games with higher rating scale (1820 -> 1850)
      makeGame({
        platform: 'lichess',
        timeClass: 'rapid',
        myRating: 1820,
        timestamp: Date.UTC(2026, 1, 4, 12, 0),
        url: 'https://lichess.org/1',
      }),
      makeGame({
        platform: 'lichess',
        timeClass: 'rapid',
        myRating: 1850,
        timestamp: Date.UTC(2026, 1, 5, 12, 0),
        url: 'https://lichess.org/2',
      }),
    ];

    const stats = computeWrappedStats({
      chessComHandle: 'MixedUser',
      lichessHandle: 'MixedUser',
      year: 2026,
      timeZone: 'UTC',
      games,
    });

    expect(stats.primaryPlatformSpeed).toBe('chesscom:blitz');
    expect(stats.eloDelta).toBe(35);
    expect(stats.peakRating).toBe(1850);
    expect(stats.peakPlatform).toBe('lichess');
    expect(stats.peakFormat).toBe('Rapid');
    expect(stats.peakRatingUrl).toBe('https://lichess.org/2');
    expect(stats.platformSpeedStats['chesscom:blitz']?.eloDelta).toBe(35);
    expect(stats.platformSpeedStats['lichess:rapid']?.eloDelta).toBe(30);
  });
});

describe('M3: Bug Fix #3 (Live-speed Flag Hunter accuracy)', () => {
  it('excludes Daily timeouts and oppLastClockSec > 10s, counts bullet/blitz <= 10s', () => {
    const games = [
      // Valid blitz flag win (4.2s left)
      makeGame({
        timeClass: 'blitz',
        outcome: 'win',
        isTimeout: true,
        isFlagWin: true,
        clock: makeClock({ oppLastClockSec: 4.2 }),
      }),
      // Valid bullet flag win (exact boundary 10.0s)
      makeGame({
        timeClass: 'bullet',
        outcome: 'win',
        isTimeout: true,
        isFlagWin: true,
        clock: makeClock({ oppLastClockSec: 10.0 }),
      }),
      // Invalid: Daily timeout even if marked isFlagWin
      makeGame({
        timeClass: 'daily',
        outcome: 'win',
        isTimeout: true,
        isFlagWin: true,
        clock: makeClock({ oppLastClockSec: 0 }),
      }),
      // Invalid: oppLastClockSec > 10s (e.g. abandonment/disconnect with 45s left)
      makeGame({
        timeClass: 'blitz',
        outcome: 'win',
        isTimeout: true,
        isFlagWin: true,
        clock: makeClock({ oppLastClockSec: 45, myLastClockSec: 3 }),
      }),
    ];

    const stats = computeWrappedStats({
      chessComHandle: 'FlagCheck',
      year: 2026,
      timeZone: 'UTC',
      games,
    });

    expect(stats.flagWins).toBe(2);
    expect(stats.flagPct).toBe(50);
  });
});

describe('M3: Bug Fix #4 (Local-TZ 53x7 Heatmap & Calendar Alignment)', () => {
  it('aligns Jan 1 startDow, includes Dec 31, and produces 53 columns across UTC, America/New_York, and Asia/Kolkata', () => {
    expect(isLeapYear(2024)).toBe(true);
    expect(isLeapYear(2025)).toBe(false);
    expect(isLeapYear(2026)).toBe(false);

    // 2026-01-01 is Thursday (dow = 4). (4 + 365) / 7 = 369/7 -> 53 columns.
    const jan1MorningUtc = makeGame({ timestamp: Date.UTC(2026, 0, 1, 10, 0, 0) });
    const dec31EveningUtc = makeGame({ timestamp: Date.UTC(2026, 11, 31, 17, 0, 0) });

    for (const tz of ['UTC', 'America/New_York', 'Asia/Kolkata']) {
      const hm = buildCalendarHeatmap([jan1MorningUtc, dec31EveningUtc], 2026, tz);
      expect(hm.heatmapStartDow).toBe(4);
      expect(hm.heatmapColumns).toBe(53);
      expect(hm.heatmapDays).toHaveLength(365);
      expect(hm.heatmapMatrix).toHaveLength(53 * 7);
      expect(hm.heatmapDays[0]).toBe(1);
      expect(hm.heatmapDays[364]).toBe(1);
      expect(hm.heatmapMatrix[hm.heatmapStartDow]).toBe(1);
      expect(hm.heatmapMatrix[hm.heatmapStartDow + 364]).toBe(1);
      expect(hm.heatmapMatrix[0]).toBeNull();
    }

    // Leap year 2024 has 366 days
    const leapHm = buildCalendarHeatmap(
      [makeGame({ timestamp: Date.UTC(2024, 11, 31, 12, 0, 0) })],
      2024,
      'UTC',
    );
    expect(leapHm.heatmapDays).toHaveLength(366);
    expect(leapHm.heatmapDays[365]).toBe(1);
  });
});

describe('M3: Bug Fix #5 (Zero-midnight honest status)', () => {
  it('reports honest zero-midnight state without synthetic winRate fallback', () => {
    const daytimeGames = [
      makeGame({ timestamp: Date.UTC(2026, 3, 10, 14, 0), outcome: 'win' }),
      makeGame({ timestamp: Date.UTC(2026, 3, 10, 15, 0), outcome: 'loss' }),
    ];

    const stats = computeWrappedStats({
      chessComHandle: 'DayPlayer',
      year: 2026,
      timeZone: 'UTC',
      games: daytimeGames,
    });

    expect(stats.dayGames).toBe(2);
    expect(stats.dayWinRate).toBe(50);
    expect(stats.midnightGames).toBe(0);
    expect(stats.midnightWinRate).toBeNull();
    expect(stats.midnightStatus).toBe('no_midnight_games');
    expect(stats.midnightStatusLabel).toBe('0 games after midnight');
  });

  it('computes midnightWinRate when midnight games (00:00..04:59 local) exist', () => {
    const games = [
      makeGame({ timestamp: Date.UTC(2026, 3, 10, 1, 30), outcome: 'win' }),
      makeGame({ timestamp: Date.UTC(2026, 3, 10, 3, 15), outcome: 'loss' }),
    ];

    const stats = computeWrappedStats({
      chessComHandle: 'NightOwl',
      year: 2026,
      timeZone: 'UTC',
      games,
    });

    expect(stats.midnightGames).toBe(2);
    expect(stats.midnightWinRate).toBe(50);
    expect(stats.midnightStatus).toBe('ok');
    expect(stats.midnightStatusLabel).toBe('50% (2 games)');
  });
});

describe('M3: Bug Fix #6 (Platform-scoped Rivalry & Mutual Opponents)', () => {
  it('isolates Chess.com and Lichess handles in findHeadToHead and detects mutual opponents', () => {
    const p1Games = [
      makeGame({
        platform: 'chesscom',
        oppName: 'Alex99',
        outcome: 'win',
        timeClass: 'blitz',
      }),
      makeGame({
        platform: 'chesscom',
        oppName: 'Alex99',
        outcome: 'loss',
        timeClass: 'bullet',
      }),
      makeGame({
        platform: 'lichess',
        oppName: 'Alex99', // Same name on Lichess, different person!
        outcome: 'win',
        timeClass: 'rapid',
      }),
      makeGame({
        platform: 'chesscom',
        oppName: 'MutualGM',
        outcome: 'win',
      }),
    ];

    const p2Games = [
      makeGame({
        platform: 'chesscom',
        oppName: 'MutualGM',
        outcome: 'loss',
      }),
      makeGame({
        platform: 'lichess',
        oppName: 'OnlyLichessOpp',
        outcome: 'win',
      }),
    ];

    const p1Opponents = extractOpponentRecords(p1Games);
    const p2Opponents = extractOpponentRecords(p2Games);

    // P2 only provided Chess.com handle "@alex99" -> must NOT count Lichess "Alex99"
    const h2hChessComOnly = findHeadToHead(p1Opponents, { chessCom: ' @Alex99 ' });
    expect(h2hChessComOnly.totalGames).toBe(2);
    expect(h2hChessComOnly.p1Wins).toBe(1);
    expect(h2hChessComOnly.p2Wins).toBe(1);
    expect(h2hChessComOnly.byPlatform.chesscom).toEqual({ p1Wins: 1, draws: 0, p2Wins: 1 });
    expect(h2hChessComOnly.byPlatform.lichess).toEqual({ p1Wins: 0, draws: 0, p2Wins: 0 });
    expect(h2hChessComOnly.bySpeed.rapid).toEqual({ p1Wins: 0, draws: 0, p2Wins: 0 });

    const mutuals = findMutualOpponents(p1Opponents, p2Opponents);
    expect(mutuals).toHaveLength(1);
    expect(mutuals[0].oppLower).toBe('mutualgm');
    expect(mutuals[0].platform).toBe('chesscom');
  });
});

describe('M3: Phase 1.4 Forensics (Clocks, Splits, Opponents, Streaks, One More Game, Openings)', () => {
  it('computes clock escape, time-bank regret, weighted pace, W/B splits, nemesis/victim, heater/tilt, and one-more-game', () => {
    const baseTs = Date.UTC(2026, 4, 10, 16, 0, 0);
    const games: NormalizedGame[] = [
      // Game 0: Win with closest flag escape (0.4s) & opening/endgame pace
      makeGame({
        id: 'c0',
        timestamp: baseTs,
        startTimestamp: baseTs - 120_000,
        myColor: 'white',
        outcome: 'win',
        myRating: 1500,
        oppRating: 1620,
        oppName: 'VictimPro',
        opening: 'Vienna Game',
        clock: makeClock({
          baseSeconds: 180,
          myLastClockSec: 0.4,
          openingAvgSecPerMove: 2.0,
          openingMoveSamples: 10,
          endgameAvgSecPerMove: 4.0,
          endgameMoveSamples: 5,
        }),
      }),
      // Game 1: Win vs VictimPro
      makeGame({
        id: 'c1',
        timestamp: baseTs + 180_000,
        startTimestamp: baseTs + 30_000,
        myColor: 'black',
        outcome: 'win',
        myRating: 1510,
        oppRating: 1550,
        oppName: 'VictimPro',
        opening: 'Caro-Kann Defense',
        clock: makeClock({
          baseSeconds: 180,
          myLastClockSec: 15,
          openingAvgSecPerMove: 5.0,
          openingMoveSamples: 10,
          endgameAvgSecPerMove: 8.0,
          endgameMoveSamples: 5,
        }),
      }),
      // Game 2: Win vs VictimPro (3 wins -> favoriteVictim)
      makeGame({
        id: 'c2',
        timestamp: baseTs + 360_000,
        startTimestamp: baseTs + 210_000,
        myColor: 'white',
        outcome: 'win',
        myRating: 1525,
        oppRating: 1530,
        oppName: 'VictimPro',
        opening: 'Vienna Game',
        clock: makeClock({
          baseSeconds: 180,
          myLastClockSec: 25,
          openingAvgSecPerMove: null,
          openingMoveSamples: 0,
        }),
      }),
      // Game 3: Loss vs NemesisBot with high time-bank regret (162s of 180s = 90%)
      makeGame({
        id: 'c3',
        timestamp: baseTs + 600_000,
        startTimestamp: baseTs + 540_000,
        myColor: 'black',
        outcome: 'loss',
        moves: 18,
        myRating: 1525,
        oppRating: 1510,
        oppName: 'NemesisBot',
        opening: 'French Defense',
        clock: makeClock({
          baseSeconds: 180,
          myLastClockSec: 162,
          openingAvgSecPerMove: null,
          openingMoveSamples: 0,
        }),
      }),
      // Game 4: Loss 40s after Game 3 (One More Game #1) + within 45m tilt window
      makeGame({
        id: 'c4',
        timestamp: baseTs + 780_000,
        startTimestamp: baseTs + 640_000,
        myColor: 'white',
        outcome: 'loss',
        moves: 10,
        myRating: 1515,
        oppRating: 1500,
        oppName: 'NemesisBot',
        opening: 'Vienna Game',
        clock: makeClock({
          baseSeconds: 180,
          myLastClockSec: 100,
          openingAvgSecPerMove: null,
          openingMoveSamples: 0,
        }),
      }),
      // Game 5: Loss 20s after Game 4 (One More Game #2) + within 45m tilt window
      makeGame({
        id: 'c5',
        timestamp: baseTs + 900_000,
        startTimestamp: baseTs + 800_000,
        myColor: 'black',
        outcome: 'loss',
        moves: 25,
        myRating: 1504,
        oppRating: 1500,
        oppName: 'NemesisBot',
        opening: 'French Defense',
        clock: makeClock({
          baseSeconds: 180,
          myLastClockSec: 50,
          openingAvgSecPerMove: null,
          openingMoveSamples: 0,
        }),
      }),
      // Game 6: Loss 120s after Game 5 (NOT < 60s), AND 50 mins later (breaks tilt window!)
      makeGame({
        id: 'c6',
        timestamp: baseTs + 900_000 + 50 * 60_000,
        startTimestamp: baseTs + 900_000 + 120_000,
        myColor: 'white',
        outcome: 'loss',
        moves: 20,
        myRating: 1495,
        oppRating: 1500,
        oppName: 'OtherGuy',
        opening: 'Vienna Game',
      }),
    ];

    const stats = computeWrappedStats({
      chessComHandle: 'ForensicsUser',
      year: 2026,
      timeZone: 'UTC',
      games,
    });

    expect(stats.closestFlagEscape?.clockSec).toBe(0.4);
    expect(stats.closestFlagEscape?.formattedClock).toBe('00:00.4');
    expect(stats.biggestTimeBankRegret?.unusedPct).toBe(90);
    expect(stats.biggestTimeBankRegret?.formattedRemaining).toBe('02:42');
    expect(stats.openingPaceSec).toBe(3.5);
    expect(stats.endgamePaceSec).toBe(6);

    expect(stats.whiteStats.games).toBe(4);
    expect(stats.whiteStats.wins).toBe(2);
    expect(stats.whiteStats.losses).toBe(2);
    expect(stats.whiteStats.winRate).toBe(50);
    expect(stats.whiteStats.bestOpening?.name).toBe('Vienna Game');

    expect(stats.blackStats.games).toBe(3);
    expect(stats.blackStats.bestOpening?.name).toBe('Caro-Kann Defense');

    expect(stats.favoriteVictim?.oppName).toBe('VictimPro');
    expect(stats.favoriteVictim?.scorePct).toBe(100);
    expect(stats.nemesis?.oppName).toBe('NemesisBot');
    expect(stats.nemesis?.scorePct).toBe(0);

    expect(stats.bestHeater?.wins).toBe(3);
    expect(stats.bestHeater?.eloGain).toBe(25);

    expect(stats.worstTilt.losses).toBe(3);
    expect(stats.worstTilt.eloDrop).toBe(21);
    expect(stats.worstTilt.minutes).toBe(5);

    // 4 total losses, 2 re-queued < 60s
    expect(stats.oneMoreGameCount).toBe(2);
    expect(stats.oneMoreGamePct).toBe(50);

    expect(stats.fastestCollapse?.moves).toBe(10);
  });

  it('enforces >= 15 opening threshold with graceful fallback 15 -> 5 -> 3 -> 1', () => {
    const makeBatch = (opening: string, count: number, wins: number) =>
      Array.from({ length: count }, (_, idx) =>
        makeGame({
          opening,
          outcome: idx < wins ? 'win' : 'loss',
        }),
      );

    // 2 openings >= 15 + 1 fluke 100% opening with 2 games (must be excluded!)
    const tier15Games = [
      ...makeBatch('Sicilian Defense', 16, 12), // 75%
      ...makeBatch('French Defense', 15, 6), // 40%
      ...makeBatch('Englund Gambit', 2, 2), // 100% fluke
      ...makeBatch('Unclassified', 20, 20), // excluded
    ];
    const stats15 = computeWrappedStats({
      chessComHandle: 'Open15',
      year: 2026,
      timeZone: 'UTC',
      games: tier15Games,
    });
    expect(stats15.openingThresholdUsed).toBe(15);
    expect(stats15.mostLethal?.name).toBe('Sicilian Defense');
    expect(stats15.cursedHabit?.name).toBe('French Defense');

    // Fallback to >= 5
    const tier5Games = [
      ...makeBatch('London System', 6, 5),
      ...makeBatch('Caro-Kann Defense', 5, 1),
      ...makeBatch("King's Gambit", 2, 2),
    ];
    const stats5 = computeWrappedStats({
      chessComHandle: 'Open5',
      year: 2026,
      timeZone: 'UTC',
      games: tier5Games,
    });
    expect(stats5.openingThresholdUsed).toBe(5);
    expect(stats5.mostLethal?.name).toBe('London System');
    expect(stats5.cursedHabit?.name).toBe('Caro-Kann Defense');

    // Fallback to >= 3
    const tier3Games = [
      ...makeBatch('Ruy Lopez', 4, 3),
      ...makeBatch('Italian Game', 3, 1),
      ...makeBatch('Scotch Game', 1, 1),
    ];
    const stats3 = computeWrappedStats({
      chessComHandle: 'Open3',
      year: 2026,
      timeZone: 'UTC',
      games: tier3Games,
    });
    expect(stats3.openingThresholdUsed).toBe(3);

    // Fallback to >= 1
    const tier1Games = [...makeBatch('Vienna Game', 2, 2), ...makeBatch('Dutch Defense', 2, 0)];
    const stats1 = computeWrappedStats({
      chessComHandle: 'Open1',
      year: 2026,
      timeZone: 'UTC',
      games: tier1Games,
    });
    expect(stats1.openingThresholdUsed).toBe(1);
    expect(stats1.mostLethal?.name).toBe('Vienna Game');
    expect(stats1.cursedHabit?.name).toBe('Dutch Defense');
  });
});

describe('M3: Viral Micro-Counters (sanAnalyzer)', () => {
  it('detects En Passant, Castling (O-O/O-O-O), Underpromotions with +/# suffixes, and handles disambiguation & pins', () => {
    // Game 1 (White): White castles O-O+, plays En Passant exd6#, and underpromotes a8=N#
    const sanWhite = [
      'e4',
      'a5',
      'Nf3',
      'Nc6',
      'Bc4',
      'Rb8',
      'O-O+', // White kingside castling with '+'
      'd5', // sets up ep? Wait: e4-e5 then d5
      'e5',
      'f5', // Black double pawn push f7->f5 (epSquare = f6)
      'exf6#', // White En Passant!
      'Nxf6',
      'a4',
      'g6',
      'a5',
      'Bg7',
      'a6',
      'O-O',
      'axb7',
      'Kh8',
      'b8=N#', // White Knight underpromotion with '#'
    ];
    const resWhite = analyzeSanMoves(sanWhite, 'white');
    expect(resWhite.castling).toBe('kingside');
    expect(resWhite.enPassantCount).toBe(1);
    expect(resWhite.underpromotions).toEqual({ knight: 1, bishop: 0, rook: 0 });

    // Game 2 (Black): Black castles O-O-O!, plays En Passant bxc3, and underpromotes h1=R+ and g1=B
    const sanBlack = [
      'd4',
      'd5',
      'Nc3',
      'Nc6',
      'Bf4',
      'Bf5',
      'Qd2',
      'Qd7',
      'O-O-O',
      'O-O-O!', // Black queenside castling with '!'
      'c4', // White double push c2->c4 (epSquare = c3)
      'dxc4', // Normal capture (NOT EP because d5xc4 captures on c4, wait: epSquare is c3!)
      'b4',
      'c3', // Black advances c4->c3
      'a4',
      'h5',
      'e4',
      'h4',
      'g4', // White double push g2->g4 (epSquare = g3)
      'hxg3+', // Black En Passant!
      'h3',
      'g2',
      'Nf3',
      'g1=B', // Black Bishop underpromotion
      'Bg2',
      'Bg6',
      'Nh4',
      'Bh7',
      'Rh2',
      'Bxf2',
      'Qxf2',
      'h2',
      'Qf1',
      'h1=R+', // Black Rook underpromotion
    ];
    const resBlack = analyzeSanMoves(sanBlack, 'black');
    expect(resBlack.castling).toBe('queenside');
    expect(resBlack.enPassantCount).toBe(1);
    expect(resBlack.underpromotions).toEqual({ knight: 0, bishop: 1, rook: 1 });

    // Disambiguation & pin resilience: White has two Rooks on a1 and f1 after O-O;
    // White Queen on e2 is pinned? Or test two Rooks where one is pinned on e-file by Black Rook on e8!
    // Board: White Ke1, Re2 (pinned on e-file? No, if Ke1, Re2, Black Re8: Re2 is pinned to Ke1 along e-file, cannot move horizontally to d2! Another White Rook on a2 can move Rd2 without disambiguation!)
    const pinAndDisambig = [
      'e4',
      'e5',
      'a4',
      'a5',
      'Ra3',
      'Ra6',
      'Nf3',
      'Nf6',
      'Be2',
      'Be7',
      'O-O',
      'O-O',
      'Re1',
      'Re8',
      'Bf1',
      'Bf8',
      'Rae3', // Disambiguated rook move
      'Rae6',
      'h3',
      'h6',
    ];
    expect(() => analyzeSanMoves(pinAndDisambig, 'white')).not.toThrow();

    // Malformed / variant SANs never throw
    const malformed = ['invalid', 'P@e4', '--', '???', 'O-O-O-O', 'e9=Z'];
    expect(() => analyzeSanMoves(malformed, 'white')).not.toThrow();

    // Aggregate viral counters
    const agg = aggregateViralCounters([
      makeGame({ myColor: 'white', sanMoves: sanWhite }),
      makeGame({ myColor: 'black', sanMoves: sanBlack }),
      makeGame({ myColor: 'white', sanMoves: ['e4', 'e5'] }),
    ]);
    expect(agg.enPassantCount).toBe(2);
    expect(agg.castling).toEqual({
      kingside: 1,
      queenside: 1,
      uncastled: 1,
      castledRate: 66.7,
    });
    expect(agg.underpromotions).toEqual({
      total: 3,
      knight: 1,
      bishop: 1,
      rook: 1,
    });

    expect(analyzeGameSan(makeGame({ myColor: 'white', sanMoves: sanWhite })).enPassantCount).toBe(
      1,
    );
  });
});

describe('M3: Deterministic 8-Archetype Classifier & Priority Tie-Breakers', () => {
  it('classifies all 8 archetypes cleanly and respects strict 1 -> 8 priority order', () => {
    // 1. bullet_addict
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          timeSplit: { bullet: 40, blitz: 50, rapid: 10, daily: 0 },
          midnightGames: 12,
          dayWinRate: 58,
          midnightWinRate: 50,
          worstTilt: {
            losses: 7,
            minutes: 20,
            dateStr: 'd',
            eloDrop: 50,
            startTimestamp: 1,
            endTimestamp: 2,
          },
        }),
      ).id,
    ).toBe('bullet_addict');

    // Priority check: if bullet_addict condition fails (midnightGames < 10), falls through to tilt_spiral (2)
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          timeSplit: { bullet: 40, blitz: 50, rapid: 10, daily: 0 },
          midnightGames: 9,
          dayWinRate: 58,
          midnightWinRate: 50,
          worstTilt: {
            losses: 5,
            minutes: 20,
            dateStr: 'd',
            eloDrop: 40,
            startTimestamp: 1,
            endTimestamp: 2,
          },
          flagPct: 30,
          flagWins: 10,
        }),
      ).id,
    ).toBe('tilt_spiral');

    // 2b. tilt_spiral via oneMoreGamePct >= 55 && worstTilt.losses >= 4
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          worstTilt: {
            losses: 4,
            minutes: 12,
            dateStr: 'd',
            eloDrop: 32,
            startTimestamp: 1,
            endTimestamp: 2,
          },
          oneMoreGamePct: 55,
        }),
      ).id,
    ).toBe('tilt_spiral');

    // 3. flag_hunter beats endgame_grinder
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          flagPct: 22,
          flagWins: 5,
          avgMoves: 48,
        }),
      ).id,
    ).toBe('flag_hunter');

    // 4. endgame_grinder beats gambiteer
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          avgMoves: 42,
          totalGames: 10,
          gambitShare: 0.25,
        }),
      ).id,
    ).toBe('endgame_grinder');

    // 5. gambiteer beats system_robot
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          gambitShare: 0.18,
          top2Share: 0.7,
          totalGames: 20,
        }),
      ).id,
    ).toBe('gambiteer');

    // 5b. gambiteer via short sharp wins (avgMoves <= 32 && winRate >= 48 && totalGames >= 10)
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          avgMoves: 32,
          winRate: 48,
          totalGames: 10,
        }),
      ).id,
    ).toBe('gambiteer');

    // 6. system_robot beats giant_killer
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          top2Share: 0.55,
          totalGames: 10,
          giantKiller: {
            myRating: 1400,
            oppRating: 1650,
            diff: 250,
            oppName: 'BigFish',
            platform: 'chesscom',
            timeClass: 'blitz',
            url: 'https://example.com',
          },
        }),
      ).id,
    ).toBe('system_robot');

    // 7. giant_killer beats weekend_warrior
    expect(
      classifyArchetype(
        makeBaseArchetypeInput({
          giantKiller: {
            myRating: 1400,
            oppRating: 1550,
            diff: 150,
            oppName: 'Boss',
            platform: 'lichess',
            timeClass: 'rapid',
            url: 'https://example.com',
          },
        }),
      ).id,
    ).toBe('giant_killer');

    // 8. weekend_warrior fallback
    expect(classifyArchetype(makeBaseArchetypeInput()).id).toBe('weekend_warrior');
  });
});

describe('M3: Single-pass LocalDateParts optimization', () => {
  it('calls getLocalDateParts strictly once per game in computeWrappedStats and matches buildCalendarHeatmap', () => {
    const games = Array.from({ length: 25 }, (_, i) =>
      makeGame({
        outcome: 'draw',
        timestamp: Date.UTC(2026, i % 12, (i % 27) + 2, i % 24, 15),
      }),
    );

    const spy = vi.spyOn(timezoneUtils, 'getLocalDateParts');
    try {
      const stats = computeWrappedStats({
        chessComHandle: 'PerfCheck',
        year: 2026,
        timeZone: 'America/New_York',
        games,
      });
      expect(spy).toHaveBeenCalledTimes(games.length);
      expect(stats.totalGames).toBe(games.length);

      const directHeatmap = buildCalendarHeatmap(games, 2026, 'America/New_York');
      expect(stats.heatmapDays).toEqual(directHeatmap.heatmapDays);
      expect(stats.monthlyCounts).toEqual(directHeatmap.monthlyCounts);
      expect(stats.heatmapMatrix).toEqual(directHeatmap.heatmapMatrix);

      const parts = games.map((g) => timezoneUtils.getLocalDateParts(g.timestamp, 'Asia/Kolkata'));
      expect(buildCalendarHeatmapFromParts(parts, 2026)).toEqual(
        buildCalendarHeatmap(games, 2026, 'Asia/Kolkata'),
      );
    } finally {
      spy.mockRestore();
    }
  });
});

describe('P1-M2: Cursed Habit Collision Guard & Anonymous Opponent Exclusion', () => {
  it('never collides cursedHabit with mostLethal and requires a distinct opening with < 50% winRate', () => {
    const makeBatch = (opening: string, count: number, wins: number) =>
      Array.from({ length: count }, (_, idx) =>
        makeGame({
          opening,
          outcome: idx < wins ? 'win' : 'loss',
        }),
      );

    // Case 1: Only 1 qualified opening -> mostLethal set, cursedHabit must be null (never identical)
    const singleOpeningStats = computeWrappedStats({
      chessComHandle: 'OneTrick',
      year: 2026,
      timeZone: 'UTC',
      games: makeBatch('London System', 10, 3),
    });
    expect(singleOpeningStats.mostLethal?.name).toBe('London System');
    expect(singleOpeningStats.cursedHabit).toBeNull();

    // Case 2: Multiple openings, all >= 50% winRate -> cursedHabit must be null
    const allWinningStats = computeWrappedStats({
      chessComHandle: 'AllGood',
      year: 2026,
      timeZone: 'UTC',
      games: [...makeBatch('Sicilian Defense', 10, 8), ...makeBatch('Italian Game', 10, 5)],
    });
    expect(allWinningStats.mostLethal?.name).toBe('Sicilian Defense');
    expect(allWinningStats.cursedHabit).toBeNull();

    // Case 3: Distinct < 50% opening -> mostLethal !== cursedHabit
    const mixedStats = computeWrappedStats({
      chessComHandle: 'MixedOpen',
      year: 2026,
      timeZone: 'UTC',
      games: [...makeBatch('Sicilian Defense', 10, 8), ...makeBatch('French Defense', 10, 4)],
    });
    expect(mixedStats.mostLethal?.name).toBe('Sicilian Defense');
    expect(mixedStats.cursedHabit?.name).toBe('French Defense');
    expect(mixedStats.cursedHabit?.name).not.toBe(mixedStats.mostLethal?.name);
  });

  it('excludes Anonymous guest games from extractOpponentRecords, nemesis/victim, and computeRivalryComparison', () => {
    const p1Games = [
      ...Array.from({ length: 5 }, (_, i) =>
        makeGame({
          id: `anon-p1-${i}`,
          platform: 'lichess',
          oppName: i % 2 === 0 ? 'Anonymous' : '  anonymous ',
          outcome: 'loss',
        }),
      ),
      ...Array.from({ length: 3 }, (_, i) =>
        makeGame({
          id: `real-p1-${i}`,
          platform: 'lichess',
          oppName: 'RealFoe',
          outcome: 'win',
        }),
      ),
    ];

    const p2Games = Array.from({ length: 4 }, (_, i) =>
      makeGame({
        id: `anon-p2-${i}`,
        platform: 'lichess',
        oppName: 'Anonymous',
        outcome: 'win',
      }),
    );

    const p1Opponents = extractOpponentRecords(p1Games);
    const p2Opponents = extractOpponentRecords(p2Games);
    expect(p1Opponents.some((o) => o.oppLower === 'anonymous')).toBe(false);
    expect(p1Opponents.map((o) => o.oppLower)).toEqual(['realfoe']);
    expect(p2Opponents).toEqual([]);
    expect(findMutualOpponents(p1Opponents, p2Opponents)).toEqual([]);

    const p1Stats = computeWrappedStats({
      lichessHandle: 'P1Li',
      year: 2026,
      timeZone: 'UTC',
      games: p1Games,
    });
    const p2Stats = computeWrappedStats({
      lichessHandle: 'P2Li',
      year: 2026,
      timeZone: 'UTC',
      games: p2Games,
    });

    expect(p1Stats.nemesis).toBeNull();
    expect(p1Stats.favoriteVictim?.oppName).toBe('RealFoe');

    const rivalry = computeRivalryComparison({
      year: 2026,
      p1: { stats: p1Stats, opponents: p1Opponents, source: 'live' },
      p2: { stats: p2Stats, opponents: p2Opponents, source: 'live' },
    });
    expect(rivalry.mutualOpponents).toEqual([]);
    expect(rivalry.mutualVictims).toEqual([]);
  });
});

describe('P2-M4: Engine, Cache, SFX, Timezone LRU & Worker Fallback Fixes', () => {
  it('computes largest-remainder timeSplit summing to 100%, honest sub-1h hoursPlayed, and skips oneMoreGame without explicit start time', () => {
    const baseTs = Date.UTC(2026, 5, 10, 12, 0, 0);
    const games: NormalizedGame[] = [
      makeGame({
        id: 'ts-1',
        timeClass: 'bullet',
        outcome: 'loss',
        timestamp: baseTs,
        startTimestamp: baseTs - 60_000,
      }),
      // Missing explicit start time (startTimestamp === timestamp fallback) -> must NOT count for oneMoreGame
      makeGame({
        id: 'ts-2',
        timeClass: 'blitz',
        outcome: 'loss',
        timestamp: baseTs + 30_000,
        startTimestamp: baseTs + 30_000,
      }),
      makeGame({
        id: 'ts-3',
        timeClass: 'rapid',
        outcome: 'win',
        timestamp: baseTs + 60_000,
        startTimestamp: baseTs + 40_000,
      }),
    ];

    const extractSpy = vi.spyOn(rivalryEngine, 'extractOpponentRecords');
    try {
      const { stats, opponents } = computeWrappedStatsWithOpponents({
        chessComHandle: 'SplitCheck',
        year: 2026,
        timeZone: 'UTC',
        games,
      });

      expect(extractSpy).toHaveBeenCalledTimes(1);
      expect(opponents.length).toBeGreaterThan(0);

      const splitSum =
        stats.timeSplit.bullet +
        stats.timeSplit.blitz +
        stats.timeSplit.rapid +
        stats.timeSplit.daily;
      expect(splitSum).toBe(100);
      expect(stats.timeSplit.daily).toBe(0);

      // (2.2 + 6.5 + 16) / 60 = 0.411h -> 0.4 (not artificially 1!)
      expect(stats.hoursPlayed).toBe(0.4);
      // Only ts-2 -> ts-3 has explicit distinct startTime (gap 10s), and ts-2 was a loss
      expect(stats.oneMoreGameCount).toBe(1);
    } finally {
      extractSpy.mockRestore();
    }
  });

  it('requires >= 10 midnight games for both players in resolveTiltLoser and handles unrated ties cleanly', () => {
    const baseTs = Date.UTC(2026, 3, 10, 1, 0, 0);
    const p1Games = [
      makeGame({ timestamp: baseTs, outcome: 'loss', myRating: 0, oppRating: 0 }),
      makeGame({ timestamp: baseTs + 60_000, outcome: 'loss', myRating: 0, oppRating: 0 }),
    ];
    const p2Games = Array.from({ length: 12 }, (_, i) =>
      makeGame({
        timestamp: baseTs + i * 60_000,
        outcome: i < 8 ? 'win' : 'loss',
        myRating: 0,
        oppRating: 0,
      }),
    );

    const p1 = computeWrappedStatsWithOpponents({
      chessComHandle: 'LowNight',
      year: 2026,
      timeZone: 'UTC',
      games: p1Games,
    });
    const p2 = computeWrappedStatsWithOpponents({
      chessComHandle: 'HighNight',
      year: 2026,
      timeZone: 'UTC',
      games: p2Games,
    });

    const comparison = computeRivalryComparison({
      year: 2026,
      p1: { stats: p1.stats, opponents: p1.opponents, source: 'live' },
      p2: { stats: p2.stats, opponents: p2.opponents, source: 'live' },
    });

    expect(comparison.tiltLoser).toBe('tie');
    expect(comparison.verdict).toContain('Both players unrated');
    expect(comparison.verdict).not.toContain('Deadlocked at 0 Peak ELO');
    expect(comparison.verdict).toContain('insufficient midnight sample');
  });

  it('shares chessBoardCore check/ply logic and rejects malformed shallow cache entries', () => {
    const squares = createInitialSquares();
    expect(isKingInCheck(squares, 'white')).toBe(false);
    expect(applySanPly(squares, 'e4', 'white', -1, -1, { strict: true }).applied).toBe(true);

    localStorage.clear();
    const key = buildCacheKey({ chessComUser: 'corrupt_check', year: 2026, timeZone: 'UTC' });
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        cacheKey: key,
        stats: { totalGames: 'not-a-number' },
        opponents: [],
      }),
    );
    expect(readCachedSummary(key)).toBeNull();

    const validStats = computeWrappedStats({
      chessComHandle: 'ValidUser',
      year: 2026,
      timeZone: 'UTC',
      games: [makeGame()],
    });
    writeCachedSummary(key, validStats, []);
    expect(readCachedSummary(key)).not.toBeNull();
  });

  it('persists sfx toggle in localStorage and falls back cleanly when Worker constructor throws', async () => {
    localStorage.clear();
    const engine1 = new SoundEngine();
    expect(engine1.isEnabled()).toBe(false);
    expect(engine1.toggle()).toBe(true);
    expect(localStorage.getItem('cw_sfx_enabled')).toBe('true');

    const engine2 = new SoundEngine();
    expect(engine2.isEnabled()).toBe(true);
    engine2.setEnabled(false);
    expect(localStorage.getItem('cw_sfx_enabled')).toBe('false');

    const origWorker = globalThis.Worker;
    class ThrowingWorker {
      constructor() {
        throw new Error('CSP blocked module worker');
      }
    }
    (globalThis as unknown as { Worker: typeof Worker }).Worker =
      ThrowingWorker as unknown as typeof Worker;

    try {
      await expect(
        runWrappedInWorker({ chessComUser: '', lichessUser: '', year: 2026, timeZone: 'UTC' })
          .promise,
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    } finally {
      globalThis.Worker = origWorker;
    }

    // Exercise timezone LRU eviction across > 260 distinct zones without throwing
    for (let i = 0; i < 270; i++) {
      expect(timezoneUtils.resolveTimeZone(`Invalid/Zone_${i}`)).toBeTruthy();
    }
  });
});
