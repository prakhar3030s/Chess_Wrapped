import {
  MIDNIGHT_END_HOUR,
  MIDNIGHT_START_HOUR,
  ONE_MORE_GAME_WINDOW_MS,
  TILT_WINDOW_MS,
} from '../config/constants.js';
import type {
  ChessWrappedStats,
  ColorSplitStat,
  FastestCollapseRecord,
  FlagEscapeRecord,
  GiantKillerRecord,
  NormalizedGame,
  OpeningStat,
  OpponentRecord,
  Platform,
  PlatformSpeedKey,
  PlatformSpeedStat,
  StreakHeaterRecord,
  TiltSpiralRecord,
  TimeBankRegretRecord,
  TimeClass,
  TimeClassLabel,
} from '../types/index.js';
import {
  formatLocalDateStr,
  getLocalDateParts,
  resolveTimeZone,
  type LocalDateParts,
} from '../utils/timezone.js';
import { classifyArchetype } from './archetypes.js';
import { buildCalendarHeatmapFromParts } from './heatmap.js';
import { GAMBIT_OPENING_FAMILIES } from './openingNormalizer.js';
import { extractOpponentRecords } from './rivalry.js';
import { aggregateViralCounters } from './sanAnalyzer.js';

export interface ComputeWrappedStatsInput {
  chessComHandle?: string;
  lichessHandle?: string;
  avatarUrl?: string;
  year: number;
  timeZone?: string;
  games: NormalizedGame[];
  truncated?: boolean;
  truncationLimit?: number;
  isLegend?: boolean;
}

const SPEED_PRIORITY: Record<TimeClass, number> = {
  blitz: 4,
  bullet: 3,
  rapid: 2,
  daily: 1,
};

const PLATFORM_PRIORITY: Record<Platform, number> = {
  chesscom: 2,
  lichess: 1,
};

function capitalizeTimeClass(tc: TimeClass): TimeClassLabel {
  switch (tc) {
    case 'bullet':
      return 'Bullet';
    case 'blitz':
      return 'Blitz';
    case 'rapid':
      return 'Rapid';
    case 'daily':
      return 'Daily';
  }
}

function parsePlatformSpeedKey(key: PlatformSpeedKey): {
  platform: Platform;
  timeClass: TimeClass;
} {
  const [platform, timeClass] = key.split(':') as [Platform, TimeClass];
  return { platform, timeClass };
}

function formatClockSec(sec: number): string {
  const safe = Math.max(0, sec);
  const tenthsTotal = Math.round(safe * 10);
  const wholeSec = Math.floor(tenthsTotal / 10);
  const tenths = tenthsTotal % 10;
  const mins = Math.floor(wholeSec / 60);
  const remSec = wholeSec % 60;

  if (wholeSec < 60) {
    return `${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}.${tenths}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;
}

interface OpeningAccumulator {
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  sampleSanMoves?: string[];
}

function finalizeOpenings(map: Map<string, OpeningAccumulator>, totalGames: number): OpeningStat[] {
  const list: OpeningStat[] = [];
  for (const acc of map.values()) {
    list.push({
      name: acc.name,
      games: acc.games,
      wins: acc.wins,
      draws: acc.draws,
      losses: acc.losses,
      pct: totalGames > 0 ? Number(((acc.games / totalGames) * 100).toFixed(1)) : 0,
      winRate: acc.games > 0 ? Number(((acc.wins / acc.games) * 100).toFixed(1)) : 0,
      ...(acc.sampleSanMoves && acc.sampleSanMoves.length > 0
        ? { sanMoves: acc.sampleSanMoves }
        : {}),
    });
  }
  list.sort((a, b) => {
    if (b.games !== a.games) return b.games - a.games;
    if (b.winRate !== a.winRate) return b.winRate - a.winRate;
    return a.name.localeCompare(b.name);
  });
  return list;
}

function selectOpeningPool(
  openings: OpeningStat[],
  minPoolSize: number,
): { threshold: 15 | 5 | 3 | 1; pool: OpeningStat[] } {
  const tiers: readonly (15 | 5 | 3 | 1)[] = [15, 5, 3, 1];
  for (const tier of tiers) {
    const filtered = openings.filter((o) => o.games >= tier);
    if (filtered.length >= minPoolSize) {
      return { threshold: tier, pool: filtered };
    }
  }
  return { threshold: 1, pool: openings };
}

function pickBestOpening(pool: OpeningStat[]): OpeningStat | null {
  if (pool.length === 0) return null;
  let best = pool[0];
  for (let i = 1; i < pool.length; i++) {
    const cur = pool[i];
    if (
      cur.winRate > best.winRate ||
      (cur.winRate === best.winRate && cur.games > best.games) ||
      (cur.winRate === best.winRate &&
        cur.games === best.games &&
        cur.name.localeCompare(best.name) < 0)
    ) {
      best = cur;
    }
  }
  return best;
}

function pickWorstOpening(pool: OpeningStat[]): OpeningStat | null {
  if (pool.length === 0) return null;
  let worst = pool[0];
  for (let i = 1; i < pool.length; i++) {
    const cur = pool[i];
    if (
      cur.winRate < worst.winRate ||
      (cur.winRate === worst.winRate && cur.games > worst.games) ||
      (cur.winRate === worst.winRate &&
        cur.games === worst.games &&
        cur.name.localeCompare(worst.name) < 0)
    ) {
      worst = cur;
    }
  }
  return worst;
}

function computeStreakSubRunEloDelta(
  games: NormalizedGame[],
  startIdx: number,
  endIdx: number,
  mode: 'gain' | 'drop',
): number {
  let totalDelta = 0;
  let runKey: PlatformSpeedKey | null = null;
  let firstRating = 0;
  let lastRating = 0;
  let runCount = 0;

  const flushRun = () => {
    if (runCount >= 2) {
      totalDelta += mode === 'gain' ? lastRating - firstRating : firstRating - lastRating;
    }
  };

  for (let i = startIdx; i <= endIdx; i++) {
    const g = games[i];
    if (g.myRating <= 0) {
      flushRun();
      runKey = null;
      runCount = 0;
      continue;
    }
    const key: PlatformSpeedKey = `${g.platform}:${g.timeClass}`;
    if (key === runKey) {
      lastRating = g.myRating;
      runCount++;
    } else {
      flushRun();
      runKey = key;
      firstRating = g.myRating;
      lastRating = g.myRating;
      runCount = 1;
    }
  }
  flushRun();

  return totalDelta;
}

function comparePrimaryBucket(
  aKey: PlatformSpeedKey,
  aGames: number,
  bKey: PlatformSpeedKey,
  bGames: number,
): number {
  if (aGames !== bGames) return aGames - bGames;
  const a = parsePlatformSpeedKey(aKey);
  const b = parsePlatformSpeedKey(bKey);
  const speedDiff = SPEED_PRIORITY[a.timeClass] - SPEED_PRIORITY[b.timeClass];
  if (speedDiff !== 0) return speedDiff;
  return PLATFORM_PRIORITY[a.platform] - PLATFORM_PRIORITY[b.platform];
}

function createEmptyColorSplit(): ColorSplitStat {
  return {
    games: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    winRate: 0,
    bestOpening: null,
  };
}

export interface WrappedStatsWithOpponents {
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
}

function computeLargestRemainderSplit(
  counts: Record<TimeClass, number>,
  total: number,
): Record<TimeClass, number> {
  if (total <= 0) {
    return { bullet: 0, blitz: 0, rapid: 0, daily: 0 };
  }

  const keys: readonly TimeClass[] = ['bullet', 'blitz', 'rapid', 'daily'];
  const entries = keys.map((key, index) => {
    const exact = (counts[key] / total) * 100;
    const floorVal = Math.floor(exact);
    return {
      key,
      index,
      floorVal,
      remainder: exact - floorVal,
      count: counts[key],
    };
  });

  const remaining = Math.max(0, 100 - entries.reduce((sum, e) => sum + e.floorVal, 0));
  const byRemainder = [...entries].sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    if (b.count !== a.count) return b.count - a.count;
    return a.index - b.index;
  });

  for (let i = 0; i < remaining; i++) {
    byRemainder[i % byRemainder.length].floorVal += 1;
  }

  const result: Record<TimeClass, number> = { bullet: 0, blitz: 0, rapid: 0, daily: 0 };
  for (const entry of entries) {
    result[entry.key] = entry.floorVal;
  }
  return result;
}

export function computeWrappedStats(input: ComputeWrappedStatsInput): ChessWrappedStats {
  return computeWrappedStatsWithOpponents(input).stats;
}

export function computeWrappedStatsWithOpponents(
  input: ComputeWrappedStatsInput,
): WrappedStatsWithOpponents {
  const resolvedTz = resolveTimeZone(input.timeZone);
  const chessComHandle = (input.chessComHandle ?? '').trim();
  const lichessHandle = (input.lichessHandle ?? '').trim();
  const displayName = chessComHandle || lichessHandle || 'Player';
  const monogram = displayName.replace(/^@/, '').slice(0, 2).toUpperCase() || 'CW';

  // Local-Timezone Year Filtering — compute local date parts strictly once per game
  const yearEntries: { game: NormalizedGame; parts: LocalDateParts }[] = [];
  for (const game of input.games) {
    const parts = getLocalDateParts(game.timestamp, resolvedTz);
    if (parts.year === input.year) {
      yearEntries.push({ game, parts });
    }
  }
  yearEntries.sort(
    (a, b) =>
      a.game.timestamp - b.game.timestamp ||
      a.game.startTimestamp - b.game.startTimestamp ||
      a.game.id.localeCompare(b.game.id),
  );

  const totalGames = yearEntries.length;
  const yearGames = new Array<NormalizedGame>(totalGames);
  const yearParts = new Array<LocalDateParts>(totalGames);
  for (let i = 0; i < totalGames; i++) {
    yearGames[i] = yearEntries[i].game;
    yearParts[i] = yearEntries[i].parts;
  }

  const heatmap = buildCalendarHeatmapFromParts(yearParts, input.year);

  const emptyWorstTilt: TiltSpiralRecord = {
    losses: 0,
    minutes: 0,
    dateStr: '',
    eloDrop: 0,
    startTimestamp: 0,
    endTimestamp: 0,
  };

  if (totalGames === 0) {
    const emptyTimeSplit: Record<TimeClass, number> = {
      bullet: 0,
      blitz: 0,
      rapid: 0,
      daily: 0,
    };
    const emptyViral = aggregateViralCounters([]);
    return {
      opponents: [],
      stats: {
        isLegend: Boolean(input.isLegend),
        year: input.year,
        timeZone: resolvedTz,
        displayName,
        chessComHandle,
        lichessHandle,
        avatarUrl: input.avatarUrl,
        monogram,
        totalGames: 0,
        chessComGames: 0,
        lichessGames: 0,
        truncated: Boolean(input.truncated),
        truncationLimit: input.truncationLimit,
        wins: 0,
        draws: 0,
        losses: 0,
        winRate: 0,
        peakRating: 0,
        peakFormat: 'Blitz',
        peakPlatform: 'chesscom',
        peakRatingUrl: '',
        primaryPlatformSpeed: 'chesscom:blitz',
        eloDelta: 0,
        platformSpeedStats: {},
        totalMoves: 0,
        avgMoves: 0,
        pawnKm: 0,
        timeSplit: emptyTimeSplit,
        hoursPlayed: 0,
        monthlyCounts: heatmap.monthlyCounts,
        heatmapStartDow: heatmap.heatmapStartDow,
        heatmapColumns: heatmap.heatmapColumns,
        heatmapDays: heatmap.heatmapDays,
        heatmapMatrix: heatmap.heatmapMatrix,
        openings: [],
        openingThresholdUsed: 1,
        mostLethal: null,
        cursedHabit: null,
        whiteStats: createEmptyColorSplit(),
        blackStats: createEmptyColorSplit(),
        giantKiller: null,
        fastestCollapse: null,
        dayGames: 0,
        dayWinRate: null,
        midnightGames: 0,
        midnightWinRate: null,
        midnightStatus: 'no_midnight_games',
        midnightStatusLabel: '0 games after midnight',
        weekendPct: 0,
        bestHeater: null,
        worstTilt: emptyWorstTilt,
        oneMoreGamePct: 0,
        oneMoreGameCount: 0,
        flagWins: 0,
        flagPct: 0,
        closestFlagEscape: null,
        biggestTimeBankRegret: null,
        openingPaceSec: null,
        endgamePaceSec: null,
        nemesis: null,
        favoriteVictim: null,
        viralCounters: emptyViral,
        archetype: classifyArchetype({
          totalGames: 0,
          winRate: 0,
          avgMoves: 0,
          timeSplit: emptyTimeSplit,
          dayWinRate: null,
          midnightGames: 0,
          midnightWinRate: null,
          worstTilt: emptyWorstTilt,
          oneMoreGamePct: 0,
          flagWins: 0,
          flagPct: 0,
          gambitShare: 0,
          top2Share: 0,
          giantKiller: null,
          weekendPct: 0,
        }),
      },
    };
  }

  let chessComGames = 0;
  let lichessGames = 0;
  let wins = 0;
  let draws = 0;
  let losses = 0;
  let totalMoves = 0;
  let flagWins = 0;
  let gambitGames = 0;

  const timeCounts: Record<TimeClass, number> = {
    bullet: 0,
    blitz: 0,
    rapid: 0,
    daily: 0,
  };

  const allSpeedBucketCounts = new Map<PlatformSpeedKey, number>();
  const platformSpeedStats: Partial<Record<PlatformSpeedKey, PlatformSpeedStat>> = {};

  let peakRating = 0;
  let peakFormat: TimeClassLabel = 'Blitz';
  let peakPlatform: Platform = 'chesscom';
  let peakRatingUrl = '';
  let peakSpeedPriority = 0;
  let peakPlatformPriority = 0;

  const openingMap = new Map<string, OpeningAccumulator>();
  const whiteOpeningMap = new Map<string, OpeningAccumulator>();
  const blackOpeningMap = new Map<string, OpeningAccumulator>();

  let whiteGames = 0;
  let whiteWins = 0;
  let whiteDraws = 0;
  let whiteLosses = 0;
  let blackGames = 0;
  let blackWins = 0;
  let blackDraws = 0;
  let blackLosses = 0;

  let dayGames = 0;
  let dayWins = 0;
  let midnightGames = 0;
  let midnightWins = 0;
  let weekendGames = 0;

  let giantKiller: GiantKillerRecord | null = null;
  let fastestCollapse: FastestCollapseRecord | null = null;
  let closestFlagEscape: FlagEscapeRecord | null = null;
  let biggestTimeBankRegret: TimeBankRegretRecord | null = null;

  let openingTimeSum = 0;
  let openingSampleSum = 0;
  let endgameTimeSum = 0;
  let endgameSampleSum = 0;

  let oneMoreGameCount = 0;

  let bestHeater: StreakHeaterRecord | null = null;
  let winStreakStart = -1;

  let worstTilt: TiltSpiralRecord = { ...emptyWorstTilt };
  let lossStreakStart = -1;

  const flushWinStreak = (endIdx: number) => {
    if (winStreakStart === -1) return;
    const streakWins = endIdx - winStreakStart + 1;
    const startTimestamp = yearGames[winStreakStart].timestamp;
    const endTimestamp = yearGames[endIdx].timestamp;
    const eloGain = Math.max(
      0,
      computeStreakSubRunEloDelta(yearGames, winStreakStart, endIdx, 'gain'),
    );
    const candidate: StreakHeaterRecord = {
      wins: streakWins,
      startTimestamp,
      endTimestamp,
      dateStr: formatLocalDateStr(startTimestamp, resolvedTz),
      eloGain,
    };

    if (
      !bestHeater ||
      candidate.wins > bestHeater.wins ||
      (candidate.wins === bestHeater.wins && candidate.eloGain > bestHeater.eloGain) ||
      (candidate.wins === bestHeater.wins &&
        candidate.eloGain === bestHeater.eloGain &&
        candidate.startTimestamp < bestHeater.startTimestamp)
    ) {
      bestHeater = candidate;
    }
    winStreakStart = -1;
  };

  const flushLossStreak = (endIdx: number) => {
    if (lossStreakStart === -1) return;
    const streakLosses = endIdx - lossStreakStart + 1;
    const startTimestamp = yearGames[lossStreakStart].timestamp;
    const endTimestamp = yearGames[endIdx].timestamp;
    const minutes = Math.max(1, Math.round((endTimestamp - startTimestamp) / 60_000));
    const eloDrop = Math.max(
      0,
      computeStreakSubRunEloDelta(yearGames, lossStreakStart, endIdx, 'drop'),
    );
    const candidate: TiltSpiralRecord = {
      losses: streakLosses,
      minutes,
      dateStr: formatLocalDateStr(startTimestamp, resolvedTz),
      eloDrop,
      startTimestamp,
      endTimestamp,
    };

    if (
      candidate.losses > worstTilt.losses ||
      (candidate.losses === worstTilt.losses && candidate.eloDrop > worstTilt.eloDrop) ||
      (candidate.losses === worstTilt.losses &&
        candidate.eloDrop === worstTilt.eloDrop &&
        candidate.minutes < worstTilt.minutes) ||
      (candidate.losses === worstTilt.losses &&
        candidate.eloDrop === worstTilt.eloDrop &&
        candidate.minutes === worstTilt.minutes &&
        candidate.startTimestamp < worstTilt.startTimestamp)
    ) {
      worstTilt = candidate;
    }
    lossStreakStart = -1;
  };

  for (let i = 0; i < totalGames; i++) {
    const g = yearGames[i];

    if (g.platform === 'chesscom') chessComGames++;
    else lichessGames++;

    if (g.outcome === 'win') wins++;
    else if (g.outcome === 'draw') draws++;
    else losses++;

    totalMoves += g.moves;

    const tc: TimeClass =
      g.timeClass === 'bullet' ||
      g.timeClass === 'blitz' ||
      g.timeClass === 'rapid' ||
      g.timeClass === 'daily'
        ? g.timeClass
        : 'blitz';
    timeCounts[tc]++;

    const bucketKey: PlatformSpeedKey = `${g.platform}:${tc}`;
    allSpeedBucketCounts.set(bucketKey, (allSpeedBucketCounts.get(bucketKey) ?? 0) + 1);

    // Bug Fix #2: Track per-(platform, timeClass) rating history
    if (g.myRating > 0) {
      let bucket = platformSpeedStats[bucketKey];
      if (!bucket) {
        bucket = {
          key: bucketKey,
          platform: g.platform,
          timeClass: tc,
          games: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          peakRating: g.myRating,
          startRating: null,
          endRating: null,
          eloDelta: 0,
          history: [],
        };
        platformSpeedStats[bucketKey] = bucket;
      }

      bucket.games++;
      if (g.outcome === 'win') bucket.wins++;
      else if (g.outcome === 'draw') bucket.draws++;
      else bucket.losses++;

      if (g.myRating > bucket.peakRating) {
        bucket.peakRating = g.myRating;
      }
      bucket.history.push({
        timestamp: g.timestamp,
        rating: g.myRating,
        url: g.url,
      });

      const sp = SPEED_PRIORITY[tc];
      const pp = PLATFORM_PRIORITY[g.platform];
      if (
        g.myRating > peakRating ||
        (g.myRating === peakRating &&
          (sp > peakSpeedPriority || (sp === peakSpeedPriority && pp > peakPlatformPriority)))
      ) {
        peakRating = g.myRating;
        peakPlatform = g.platform;
        peakFormat = capitalizeTimeClass(tc);
        peakRatingUrl = g.url;
        peakSpeedPriority = sp;
        peakPlatformPriority = pp;
      }
    }

    // Bug Fix #3: Engine-level flag win enforcement
    if (
      g.isFlagWin &&
      (tc === 'bullet' || tc === 'blitz') &&
      (g.clock?.oppLastClockSec === undefined ||
        g.clock.oppLastClockSec === null ||
        g.clock.oppLastClockSec <= 10)
    ) {
      flagWins++;
    }

    // Local timezone time-of-day & weekend checks (reusing precomputed parts)
    const localParts = yearParts[i];
    if (localParts.hour >= 8 && localParts.hour < 22) {
      dayGames++;
      if (g.outcome === 'win') dayWins++;
    } else if (localParts.hour >= MIDNIGHT_START_HOUR && localParts.hour < MIDNIGHT_END_HOUR) {
      midnightGames++;
      if (g.outcome === 'win') midnightWins++;
    }
    if (localParts.dow === 0 || localParts.dow === 6) {
      weekendGames++;
    }

    // Openings & Color splits
    const openingName = (g.opening || 'Unclassified').trim() || 'Unclassified';
    if (GAMBIT_OPENING_FAMILIES.has(openingName)) {
      gambitGames++;
    }

    const updateOpeningAcc = (targetMap: Map<string, OpeningAccumulator>) => {
      if (openingName === 'Unclassified') return;
      let acc = targetMap.get(openingName);
      if (!acc) {
        acc = { name: openingName, games: 0, wins: 0, draws: 0, losses: 0 };
        targetMap.set(openingName, acc);
      }
      acc.games++;
      if (g.outcome === 'win') acc.wins++;
      else if (g.outcome === 'draw') acc.draws++;
      else acc.losses++;
      if (
        g.sanMoves.length > 0 &&
        (!acc.sampleSanMoves || (acc.sampleSanMoves.length < 6 && g.sanMoves.length >= 6))
      ) {
        acc.sampleSanMoves = g.sanMoves.slice(0, 12);
      }
    };

    updateOpeningAcc(openingMap);
    if (g.myColor === 'white') {
      whiteGames++;
      if (g.outcome === 'win') whiteWins++;
      else if (g.outcome === 'draw') whiteDraws++;
      else whiteLosses++;
      updateOpeningAcc(whiteOpeningMap);
    } else {
      blackGames++;
      if (g.outcome === 'win') blackWins++;
      else if (g.outcome === 'draw') blackDraws++;
      else blackLosses++;
      updateOpeningAcc(blackOpeningMap);
    }

    // Giant Killer
    if (g.outcome === 'win' && g.myRating > 0 && g.oppRating > 0) {
      const diff = g.oppRating - g.myRating;
      if (
        diff > 0 &&
        (!giantKiller ||
          diff > giantKiller.diff ||
          (diff === giantKiller.diff && g.oppRating > giantKiller.oppRating))
      ) {
        giantKiller = {
          myRating: g.myRating,
          oppRating: g.oppRating,
          diff,
          oppName: g.oppName,
          platform: g.platform,
          timeClass: tc,
          url: g.url,
        };
      }
    }

    // Fastest Collapse
    if (g.outcome === 'loss' && g.moves >= 2) {
      if (!fastestCollapse || g.moves < fastestCollapse.moves) {
        fastestCollapse = {
          moves: g.moves,
          oppName: g.oppName,
          platform: g.platform,
          timeClass: tc,
          url: g.url,
          myColor: g.myColor,
          sanMoves: g.sanMoves.length > 0 ? g.sanMoves.slice(0, 400) : undefined,
          termination: g.termination,
        };
      }
    }

    // Phase 1.4 Clock Forensics (non-daily)
    if (tc !== 'daily' && g.clock) {
      const { myLastClockSec, baseSeconds } = g.clock;

      if (
        g.outcome === 'win' &&
        myLastClockSec !== null &&
        myLastClockSec !== undefined &&
        myLastClockSec >= 0
      ) {
        if (
          !closestFlagEscape ||
          myLastClockSec < closestFlagEscape.clockSec ||
          (myLastClockSec === closestFlagEscape.clockSec &&
            g.oppRating > closestFlagEscape.oppRating) ||
          (myLastClockSec === closestFlagEscape.clockSec &&
            g.oppRating === closestFlagEscape.oppRating &&
            g.timestamp < closestFlagEscape.timestamp)
        ) {
          closestFlagEscape = {
            clockSec: myLastClockSec,
            formattedClock: formatClockSec(myLastClockSec),
            oppName: g.oppName,
            oppRating: g.oppRating,
            timeClass: tc,
            platform: g.platform,
            url: g.url,
            timestamp: g.timestamp,
          };
        }
      }

      if (
        g.outcome === 'loss' &&
        g.moves >= 5 &&
        baseSeconds !== null &&
        baseSeconds > 0 &&
        myLastClockSec !== null &&
        myLastClockSec !== undefined &&
        myLastClockSec >= 0
      ) {
        const unusedPct = Math.min(100, Number(((myLastClockSec / baseSeconds) * 100).toFixed(1)));
        if (
          !biggestTimeBankRegret ||
          unusedPct > biggestTimeBankRegret.unusedPct ||
          (unusedPct === biggestTimeBankRegret.unusedPct &&
            myLastClockSec > biggestTimeBankRegret.remainingSec) ||
          (unusedPct === biggestTimeBankRegret.unusedPct &&
            myLastClockSec === biggestTimeBankRegret.remainingSec &&
            baseSeconds > biggestTimeBankRegret.baseSeconds) ||
          (unusedPct === biggestTimeBankRegret.unusedPct &&
            myLastClockSec === biggestTimeBankRegret.remainingSec &&
            baseSeconds === biggestTimeBankRegret.baseSeconds &&
            g.timestamp < biggestTimeBankRegret.timestamp)
        ) {
          biggestTimeBankRegret = {
            unusedPct,
            remainingSec: myLastClockSec,
            baseSeconds,
            formattedRemaining: formatClockSec(myLastClockSec),
            moves: g.moves,
            oppName: g.oppName,
            timeClass: tc,
            platform: g.platform,
            url: g.url,
            timestamp: g.timestamp,
          };
        }
      }

      if (g.clock.openingAvgSecPerMove !== null && g.clock.openingMoveSamples > 0) {
        openingTimeSum += g.clock.openingAvgSecPerMove * g.clock.openingMoveSamples;
        openingSampleSum += g.clock.openingMoveSamples;
      }

      if (g.clock.endgameAvgSecPerMove !== null && g.clock.endgameMoveSamples > 0) {
        endgameTimeSum += g.clock.endgameAvgSecPerMove * g.clock.endgameMoveSamples;
        endgameSampleSum += g.clock.endgameMoveSamples;
      }
    }

    // One More Game Index (< 60s re-queue after a loss), only when next game has an explicit start time
    if (g.outcome === 'loss' && i + 1 < totalGames) {
      const nextGame = yearGames[i + 1];
      const hasDistinctStartTime =
        Number.isFinite(nextGame.startTimestamp) &&
        nextGame.startTimestamp > 0 &&
        nextGame.startTimestamp < nextGame.timestamp;
      if (hasDistinctStartTime) {
        const gapMs = nextGame.startTimestamp - g.timestamp;
        if (gapMs >= 0 && gapMs < ONE_MORE_GAME_WINDOW_MS) {
          oneMoreGameCount++;
        }
      }
    }

    // Best Heater (consecutive wins) & Worst Tilt Spiral (consecutive losses within <= 45 min)
    if (g.outcome === 'win') {
      flushLossStreak(i - 1);
      if (winStreakStart === -1) {
        winStreakStart = i;
      }
    } else if (g.outcome === 'loss') {
      flushWinStreak(i - 1);
      if (lossStreakStart === -1) {
        lossStreakStart = i;
      } else {
        const prevLossTime = yearGames[i - 1].timestamp;
        if (g.timestamp - prevLossTime > TILT_WINDOW_MS) {
          flushLossStreak(i - 1);
          lossStreakStart = i;
        }
      }
    } else {
      flushWinStreak(i - 1);
      flushLossStreak(i - 1);
    }
  }

  flushWinStreak(totalGames - 1);
  flushLossStreak(totalGames - 1);

  // Finalize per-(platform, timeClass) stats
  for (const stat of Object.values(platformSpeedStats)) {
    if (!stat) continue;
    stat.startRating = stat.history[0]?.rating ?? null;
    stat.endRating = stat.history[stat.history.length - 1]?.rating ?? null;
    stat.eloDelta =
      stat.history.length >= 2 && stat.startRating !== null && stat.endRating !== null
        ? stat.endRating - stat.startRating
        : 0;
  }

  // Determine primaryPlatformSpeed
  let primaryPlatformSpeed: PlatformSpeedKey = 'chesscom:blitz';
  const ratedKeys = Object.keys(platformSpeedStats) as PlatformSpeedKey[];
  if (ratedKeys.length > 0) {
    primaryPlatformSpeed = ratedKeys[0];
    for (let i = 1; i < ratedKeys.length; i++) {
      const k = ratedKeys[i];
      const curGames = platformSpeedStats[k]?.games ?? 0;
      const bestGames = platformSpeedStats[primaryPlatformSpeed]?.games ?? 0;
      if (comparePrimaryBucket(k, curGames, primaryPlatformSpeed, bestGames) > 0) {
        primaryPlatformSpeed = k;
      }
    }
  } else {
    const allKeys = Array.from(allSpeedBucketCounts.keys());
    if (allKeys.length > 0) {
      primaryPlatformSpeed = allKeys[0];
      for (let i = 1; i < allKeys.length; i++) {
        const k = allKeys[i];
        const curGames = allSpeedBucketCounts.get(k) ?? 0;
        const bestGames = allSpeedBucketCounts.get(primaryPlatformSpeed) ?? 0;
        if (comparePrimaryBucket(k, curGames, primaryPlatformSpeed, bestGames) > 0) {
          primaryPlatformSpeed = k;
        }
      }
    }
  }

  const eloDelta = platformSpeedStats[primaryPlatformSpeed]?.eloDelta ?? 0;
  if (peakRating === 0) {
    const parsedPrimary = parsePlatformSpeedKey(primaryPlatformSpeed);
    peakPlatform = parsedPrimary.platform;
    peakFormat = capitalizeTimeClass(parsedPrimary.timeClass);
    peakRatingUrl = '';
  }

  const timeSplit = computeLargestRemainderSplit(timeCounts, totalGames);

  const totalMinutes =
    timeCounts.bullet * 2.2 +
    timeCounts.blitz * 6.5 +
    timeCounts.rapid * 16 +
    timeCounts.daily * 12;
  const rawHours = totalMinutes / 60;
  const hoursPlayed =
    totalGames === 0
      ? 0
      : totalMinutes >= 60
        ? Math.round(rawHours)
        : Math.max(0.1, Number(rawHours.toFixed(1)));

  const winRate = Number(((wins / totalGames) * 100).toFixed(1));
  const avgMoves = Math.round(totalMoves / totalGames);
  const pawnKm = Number(((totalMoves * 0.05) / 1000).toFixed(1));

  // Bug Fix #5: Honest Zero-Midnight status
  const dayWinRate = dayGames > 0 ? Number(((dayWins / dayGames) * 100).toFixed(1)) : null;
  const midnightWinRate =
    midnightGames > 0 ? Number(((midnightWins / midnightGames) * 100).toFixed(1)) : null;
  const midnightStatus = midnightGames > 0 ? 'ok' : 'no_midnight_games';
  const midnightStatusLabel =
    midnightGames > 0 ? `${midnightWinRate}% (${midnightGames} games)` : '0 games after midnight';
  const weekendPct = Number(((weekendGames / totalGames) * 100).toFixed(1));

  const oneMoreGamePct = losses > 0 ? Number(((oneMoreGameCount / losses) * 100).toFixed(1)) : 0;
  const flagPct = wins > 0 ? Number(((flagWins / wins) * 100).toFixed(1)) : 0;

  const openingPaceSec =
    openingSampleSum > 0 ? Number((openingTimeSum / openingSampleSum).toFixed(1)) : null;
  const endgamePaceSec =
    endgameSampleSum > 0 ? Number((endgameTimeSum / endgameSampleSum).toFixed(1)) : null;

  // Openings & thresholds
  const allOpenings = finalizeOpenings(openingMap, totalGames);
  const openings = allOpenings.slice(0, 5);
  const { threshold: openingThresholdUsed, pool: openingPool } = selectOpeningPool(allOpenings, 2);
  const mostLethal = pickBestOpening(openingPool);
  const cursedPool = openingPool.filter(
    (o) => (!mostLethal || o.name !== mostLethal.name) && o.winRate < 50,
  );
  const cursedHabit = pickWorstOpening(cursedPool);

  const whiteAllOpenings = finalizeOpenings(whiteOpeningMap, whiteGames);
  const blackAllOpenings = finalizeOpenings(blackOpeningMap, blackGames);
  const whitePool = selectOpeningPool(whiteAllOpenings, 1).pool;
  const blackPool = selectOpeningPool(blackAllOpenings, 1).pool;

  const whiteStats: ColorSplitStat = {
    games: whiteGames,
    wins: whiteWins,
    draws: whiteDraws,
    losses: whiteLosses,
    winRate: whiteGames > 0 ? Number(((whiteWins / whiteGames) * 100).toFixed(1)) : 0,
    bestOpening: pickBestOpening(whitePool),
  };

  const blackStats: ColorSplitStat = {
    games: blackGames,
    wins: blackWins,
    draws: blackDraws,
    losses: blackLosses,
    winRate: blackGames > 0 ? Number(((blackWins / blackGames) * 100).toFixed(1)) : 0,
    bestOpening: pickBestOpening(blackPool),
  };

  // Nemesis & Favorite Victim (min 3 games)
  const opponents = extractOpponentRecords(yearGames);
  const eligibleOpponents = opponents.filter((o) => o.games >= 3);

  let nemesis: OpponentRecord | null = null;
  let favoriteVictim: OpponentRecord | null = null;

  for (const opp of eligibleOpponents) {
    if (opp.losses > opp.wins) {
      if (
        !nemesis ||
        opp.scorePct < nemesis.scorePct ||
        (opp.scorePct === nemesis.scorePct && opp.losses > nemesis.losses) ||
        (opp.scorePct === nemesis.scorePct &&
          opp.losses === nemesis.losses &&
          opp.games > nemesis.games) ||
        (opp.scorePct === nemesis.scorePct &&
          opp.losses === nemesis.losses &&
          opp.games === nemesis.games &&
          opp.oppLower.localeCompare(nemesis.oppLower) < 0)
      ) {
        nemesis = opp;
      }
    }

    if (opp.wins > opp.losses) {
      if (
        !favoriteVictim ||
        opp.scorePct > favoriteVictim.scorePct ||
        (opp.scorePct === favoriteVictim.scorePct && opp.wins > favoriteVictim.wins) ||
        (opp.scorePct === favoriteVictim.scorePct &&
          opp.wins === favoriteVictim.wins &&
          opp.games > favoriteVictim.games) ||
        (opp.scorePct === favoriteVictim.scorePct &&
          opp.wins === favoriteVictim.wins &&
          opp.games === favoriteVictim.games &&
          opp.oppLower.localeCompare(favoriteVictim.oppLower) < 0)
      ) {
        favoriteVictim = opp;
      }
    }
  }

  // Viral micro-counters & 8-Archetype Classifier
  const viralCounters = aggregateViralCounters(yearGames);
  const gambitShare = gambitGames / totalGames;
  const top2Share = ((openings[0]?.games ?? 0) + (openings[1]?.games ?? 0)) / totalGames;

  const archetype = classifyArchetype({
    totalGames,
    winRate,
    avgMoves,
    timeSplit,
    dayWinRate,
    midnightGames,
    midnightWinRate,
    worstTilt,
    oneMoreGamePct,
    flagWins,
    flagPct,
    gambitShare,
    top2Share,
    topOpeningName: openings[0]?.name,
    giantKiller,
    weekendPct,
  });

  return {
    opponents,
    stats: {
      isLegend: Boolean(input.isLegend),
      year: input.year,
      timeZone: resolvedTz,
      displayName,
      chessComHandle,
      lichessHandle,
      avatarUrl: input.avatarUrl,
      monogram,
      totalGames,
      chessComGames,
      lichessGames,
      truncated: Boolean(input.truncated),
      truncationLimit: input.truncationLimit,
      wins,
      draws,
      losses,
      winRate,
      peakRating,
      peakFormat,
      peakPlatform,
      peakRatingUrl,
      primaryPlatformSpeed,
      eloDelta,
      platformSpeedStats,
      totalMoves,
      avgMoves,
      pawnKm,
      timeSplit,
      hoursPlayed,
      monthlyCounts: heatmap.monthlyCounts,
      heatmapStartDow: heatmap.heatmapStartDow,
      heatmapColumns: heatmap.heatmapColumns,
      heatmapDays: heatmap.heatmapDays,
      heatmapMatrix: heatmap.heatmapMatrix,
      openings,
      openingThresholdUsed,
      mostLethal,
      cursedHabit,
      whiteStats,
      blackStats,
      giantKiller,
      fastestCollapse,
      dayGames,
      dayWinRate,
      midnightGames,
      midnightWinRate,
      midnightStatus,
      midnightStatusLabel,
      weekendPct,
      bestHeater,
      worstTilt,
      oneMoreGamePct,
      oneMoreGameCount,
      flagWins,
      flagPct,
      closestFlagEscape,
      biggestTimeBankRegret,
      openingPaceSec,
      endgamePaceSec,
      nemesis,
      favoriteVictim,
      viralCounters,
      archetype,
      topSignatureOpeningMoves: openings[0]?.sanMoves,
    },
  };
}
