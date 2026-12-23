import type {
  ChessWrappedStats,
  CompatibilityBreakdown,
  CompatibilityScoreResult,
  HeadToHeadSummary,
  MutualOpponentRecord,
  NormalizedGame,
  OpponentRecord,
  Platform,
  RivalryComparisonResult,
  RivalryPlayerData,
  TimeClass,
} from '../types/index.js';

function normalizeHandle(handle?: string): string {
  return (handle ?? '').trim().toLowerCase().replace(/^@/, '');
}

function createEmptySpeedCounts(): Record<TimeClass, { w: number; d: number; l: number }> {
  return {
    bullet: { w: 0, d: 0, l: 0 },
    blitz: { w: 0, d: 0, l: 0 },
    rapid: { w: 0, d: 0, l: 0 },
    daily: { w: 0, d: 0, l: 0 },
  };
}

function createEmptyH2HSpeed(): Record<
  TimeClass,
  { p1Wins: number; draws: number; p2Wins: number }
> {
  return {
    bullet: { p1Wins: 0, draws: 0, p2Wins: 0 },
    blitz: { p1Wins: 0, draws: 0, p2Wins: 0 },
    rapid: { p1Wins: 0, draws: 0, p2Wins: 0 },
    daily: { p1Wins: 0, draws: 0, p2Wins: 0 },
  };
}

function createEmptyH2HPlatform(): Record<
  Platform,
  { p1Wins: number; draws: number; p2Wins: number }
> {
  return {
    chesscom: { p1Wins: 0, draws: 0, p2Wins: 0 },
    lichess: { p1Wins: 0, draws: 0, p2Wins: 0 },
  };
}

function computeScorePct(wins: number, draws: number, games: number): number {
  if (games <= 0) return 0;
  return Number((((wins + 0.5 * draws) / games) * 100).toFixed(1));
}

/**
 * Extracts compact per-opponent records keyed by `(platform, oppLower)` so cached
 * summaries retain full Head-to-Head and Mutual Opponent detection.
 */
export function extractOpponentRecords(games: NormalizedGame[]): OpponentRecord[] {
  const map = new Map<string, OpponentRecord>();

  for (const game of games) {
    const rawName = (game.oppName ?? '').trim();
    const oppLower = normalizeHandle(rawName);
    if (!oppLower || oppLower === 'anonymous') continue;

    const key = `${game.platform}:${oppLower}`;
    let rec = map.get(key);
    if (!rec) {
      rec = {
        oppName: rawName,
        oppLower,
        platform: game.platform,
        games: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        scorePct: 0,
        bySpeed: createEmptySpeedCounts(),
        lastTimestamp: game.timestamp,
      };
      map.set(key, rec);
    } else if (game.timestamp >= rec.lastTimestamp) {
      rec.oppName = rawName;
      rec.lastTimestamp = game.timestamp;
    }

    rec.games++;
    const tc: TimeClass =
      game.timeClass === 'bullet' ||
      game.timeClass === 'blitz' ||
      game.timeClass === 'rapid' ||
      game.timeClass === 'daily'
        ? game.timeClass
        : 'blitz';

    if (game.outcome === 'win') {
      rec.wins++;
      rec.bySpeed[tc].w++;
    } else if (game.outcome === 'draw') {
      rec.draws++;
      rec.bySpeed[tc].d++;
    } else {
      rec.losses++;
      rec.bySpeed[tc].l++;
    }
  }

  const records = Array.from(map.values());
  for (const rec of records) {
    rec.scorePct = computeScorePct(rec.wins, rec.draws, rec.games);
  }

  records.sort((a, b) => {
    if (b.games !== a.games) return b.games - a.games;
    if (a.platform !== b.platform) return a.platform.localeCompare(b.platform);
    return a.oppLower.localeCompare(b.oppLower);
  });

  return records;
}

/**
 * Finds platform-scoped Head-to-Head results between Player 1's cached opponent records
 * and Player 2's Chess.com / Lichess handles.
 * Never conflates identically named users across platforms.
 */
export function findHeadToHead(
  p1Opponents: OpponentRecord[],
  p2Handles: { chessCom?: string; lichess?: string },
): HeadToHeadSummary {
  const chessComNorm = normalizeHandle(p2Handles.chessCom);
  const lichessNorm = normalizeHandle(p2Handles.lichess);

  const summary: HeadToHeadSummary = {
    p1Wins: 0,
    draws: 0,
    p2Wins: 0,
    totalGames: 0,
    bySpeed: createEmptyH2HSpeed(),
    byPlatform: createEmptyH2HPlatform(),
  };

  if (!chessComNorm && !lichessNorm) {
    return summary;
  }

  const speeds: readonly TimeClass[] = ['bullet', 'blitz', 'rapid', 'daily'];

  for (const rec of p1Opponents) {
    const matchesChessCom =
      rec.platform === 'chesscom' && chessComNorm !== '' && rec.oppLower === chessComNorm;
    const matchesLichess =
      rec.platform === 'lichess' && lichessNorm !== '' && rec.oppLower === lichessNorm;

    if (!matchesChessCom && !matchesLichess) continue;

    summary.p1Wins += rec.wins;
    summary.draws += rec.draws;
    summary.p2Wins += rec.losses;
    summary.totalGames += rec.games;

    summary.byPlatform[rec.platform].p1Wins += rec.wins;
    summary.byPlatform[rec.platform].draws += rec.draws;
    summary.byPlatform[rec.platform].p2Wins += rec.losses;

    for (const tc of speeds) {
      const bucket = rec.bySpeed[tc];
      if (!bucket) continue;
      summary.bySpeed[tc].p1Wins += bucket.w;
      summary.bySpeed[tc].draws += bucket.d;
      summary.bySpeed[tc].p2Wins += bucket.l;
    }
  }

  return summary;
}

/**
 * Detects shared opponents faced on the exact same platform by both Player 1 and Player 2.
 */
export function findMutualOpponents(
  p1Opponents: OpponentRecord[],
  p2Opponents: OpponentRecord[],
): MutualOpponentRecord[] {
  const p1Map = new Map<string, OpponentRecord>();
  for (const rec of p1Opponents) {
    p1Map.set(`${rec.platform}:${rec.oppLower}`, rec);
  }

  const mutuals: MutualOpponentRecord[] = [];
  for (const p2Rec of p2Opponents) {
    if (!p2Rec.oppLower || p2Rec.oppLower === 'anonymous') continue;
    const p1Rec = p1Map.get(`${p2Rec.platform}:${p2Rec.oppLower}`);
    if (!p1Rec) continue;
    mutuals.push({
      oppName: p1Rec.oppName || p2Rec.oppName,
      oppLower: p1Rec.oppLower,
      platform: p1Rec.platform,
      p1Record: p1Rec,
      p2Record: p2Rec,
    });
  }

  mutuals.sort((a, b) => {
    const totalA = a.p1Record.games + a.p2Record.games;
    const totalB = b.p1Record.games + b.p2Record.games;
    if (totalB !== totalA) return totalB - totalA;
    if (a.platform !== b.platform) return a.platform.localeCompare(b.platform);
    return a.oppLower.localeCompare(b.oppLower);
  });

  return mutuals;
}

function invertHeadToHeadSummary(src: HeadToHeadSummary): HeadToHeadSummary {
  return {
    p1Wins: src.p2Wins,
    draws: src.draws,
    p2Wins: src.p1Wins,
    totalGames: src.totalGames,
    bySpeed: {
      bullet: {
        p1Wins: src.bySpeed.bullet.p2Wins,
        draws: src.bySpeed.bullet.draws,
        p2Wins: src.bySpeed.bullet.p1Wins,
      },
      blitz: {
        p1Wins: src.bySpeed.blitz.p2Wins,
        draws: src.bySpeed.blitz.draws,
        p2Wins: src.bySpeed.blitz.p1Wins,
      },
      rapid: {
        p1Wins: src.bySpeed.rapid.p2Wins,
        draws: src.bySpeed.rapid.draws,
        p2Wins: src.bySpeed.rapid.p1Wins,
      },
      daily: {
        p1Wins: src.bySpeed.daily.p2Wins,
        draws: src.bySpeed.daily.draws,
        p2Wins: src.bySpeed.daily.p1Wins,
      },
    },
    byPlatform: {
      chesscom: {
        p1Wins: src.byPlatform.chesscom.p2Wins,
        draws: src.byPlatform.chesscom.draws,
        p2Wins: src.byPlatform.chesscom.p1Wins,
      },
      lichess: {
        p1Wins: src.byPlatform.lichess.p2Wins,
        draws: src.byPlatform.lichess.draws,
        p2Wins: src.byPlatform.lichess.p1Wins,
      },
    },
  };
}

/**
 * Computes direct Head-to-Head score across both platforms with symmetric fallback
 * when Player 1's opponent records are missing/truncated but Player 2's records contain the match.
 */
export function computeDirectHeadToHead(
  p1Opponents: OpponentRecord[],
  p1Handles: { chessCom?: string; lichess?: string },
  p2Opponents: OpponentRecord[],
  p2Handles: { chessCom?: string; lichess?: string },
): { h2h: HeadToHeadSummary; hasSharedPlatform: boolean } {
  const hasSharedPlatform = Boolean(
    (normalizeHandle(p1Handles.chessCom) && normalizeHandle(p2Handles.chessCom)) ||
    (normalizeHandle(p1Handles.lichess) && normalizeHandle(p2Handles.lichess)),
  );

  const p1Result = findHeadToHead(p1Opponents, {
    chessCom: p2Handles.chessCom,
    lichess: p2Handles.lichess,
  });

  if (p1Result.totalGames === 0 && p2Opponents.length > 0) {
    const p2Result = findHeadToHead(p2Opponents, {
      chessCom: p1Handles.chessCom,
      lichess: p1Handles.lichess,
    });
    if (p2Result.totalGames > 0) {
      return {
        h2h: invertHeadToHeadSummary(p2Result),
        hasSharedPlatform,
      };
    }
  }

  return {
    h2h: p1Result,
    hasSharedPlatform,
  };
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function resolvePairingLabelAndSummary(
  score: number,
  chaosScore: number,
  breakdown: CompatibilityBreakdown,
  sharedOpenings: string[],
): { label: string; summary: string } {
  if (chaosScore >= 65 && breakdown.lateNightScore >= 65) {
    return {
      label: 'Midnight Chaos Twins',
      summary:
        'High-speed pre-moves, late-night tilt spirals, and relentless clock pressure on both sides.',
    };
  }
  if (score >= 78 && breakdown.openingOverlap >= 50) {
    return {
      label: 'Theory Mirror Match',
      summary: `Shared repertoire (${sharedOpenings[0] ?? 'mirror lines'}) and tightly aligned pace profiles.`,
    };
  }
  if (score >= 60) {
    return {
      label: 'Tactical Counterweights',
      summary:
        'Strong time-control chemistry with contrasting instincts—every clash tests who sets the tempo.',
    };
  }
  if (chaosScore >= 60) {
    return {
      label: 'Volatile Blitz Collision',
      summary:
        'Low structural overlap, high clock volatility—expect sudden blunders and time-scramble swings.',
    };
  }
  return {
    label: 'Opposite Worlds',
    summary:
      'Distinct opening DNA, pacing, and playing hours—a classic clash of incompatible chess styles.',
  };
}

/**
 * Computes Chess Compatibility & Chaos Score (0..100) from time-control overlap,
 * move length similarity, opening repertoire overlap, and late-night alignment.
 */
export function computeCompatibilityScore(
  p1: ChessWrappedStats,
  p2: ChessWrappedStats,
): CompatibilityScoreResult {
  const speeds: readonly TimeClass[] = ['bullet', 'blitz', 'rapid', 'daily'];

  const p1SplitSum = speeds.reduce((acc, tc) => acc + Math.max(0, p1.timeSplit[tc] ?? 0), 0);
  const p2SplitSum = speeds.reduce((acc, tc) => acc + Math.max(0, p2.timeSplit[tc] ?? 0), 0);

  let timeControlOverlap = 0;
  if (p1SplitSum > 0 && p2SplitSum > 0) {
    let overlapSum = 0;
    for (const tc of speeds) {
      const n1 = Math.max(0, p1.timeSplit[tc] ?? 0) / p1SplitSum;
      const n2 = Math.max(0, p2.timeSplit[tc] ?? 0) / p2SplitSum;
      overlapSum += Math.min(n1, n2);
    }
    timeControlOverlap = clampPct(overlapSum * 100);
  }

  const moveLengthScore =
    p1.totalGames <= 0 || p2.totalGames <= 0
      ? 0
      : clampPct(100 - Math.abs(p1.avgMoves - p2.avgMoves) * 4);

  const p1OpenMap = new Map<string, { name: string; pct: number }>();
  for (const op of p1.openings) {
    const key = op.name.trim().toLowerCase();
    if (!key) continue;
    const prev = p1OpenMap.get(key);
    const pctVal = Math.max(0, op.pct);
    p1OpenMap.set(key, { name: prev?.name ?? op.name, pct: (prev?.pct ?? 0) + pctVal });
  }

  const p2OpenMap = new Map<string, { name: string; pct: number }>();
  for (const op of p2.openings) {
    const key = op.name.trim().toLowerCase();
    if (!key) continue;
    const prev = p2OpenMap.get(key);
    const pctVal = Math.max(0, op.pct);
    p2OpenMap.set(key, { name: prev?.name ?? op.name, pct: (prev?.pct ?? 0) + pctVal });
  }

  const allOpeningKeys = new Set<string>([...p1OpenMap.keys(), ...p2OpenMap.keys()]);
  let sumMin = 0;
  let sumMax = 0;
  const sharedPairs: { name: string; combinedPct: number }[] = [];

  for (const key of allOpeningKeys) {
    const e1 = p1OpenMap.get(key);
    const e2 = p2OpenMap.get(key);
    const w1 = e1?.pct ?? 0;
    const w2 = e2?.pct ?? 0;
    sumMin += Math.min(w1, w2);
    sumMax += Math.max(w1, w2);
    if (e1 && e2) {
      sharedPairs.push({
        name: e1.name || e2.name,
        combinedPct: w1 + w2,
      });
    }
  }

  sharedPairs.sort((a, b) => {
    if (b.combinedPct !== a.combinedPct) return b.combinedPct - a.combinedPct;
    return a.name.localeCompare(b.name);
  });

  const sharedOpenings = sharedPairs.map((item) => item.name);
  const openingOverlap = sumMax > 0 ? clampPct((sumMin / sumMax) * 100) : 0;

  const p1NightPct = p1.totalGames > 0 ? (p1.midnightGames / p1.totalGames) * 100 : 0;
  const p2NightPct = p2.totalGames > 0 ? (p2.midnightGames / p2.totalGames) * 100 : 0;
  const lateNightScore = clampPct(100 - Math.abs(p1NightPct - p2NightPct) * 2.5);

  const breakdown: CompatibilityBreakdown = {
    timeControlOverlap,
    moveLengthScore,
    openingOverlap,
    lateNightScore,
  };

  const score = clampPct(
    0.3 * timeControlOverlap +
      0.25 * moveLengthScore +
      0.25 * openingOverlap +
      0.2 * lateNightScore,
  );

  const avgBullet =
    (Math.max(0, p1.timeSplit.bullet ?? 0) + Math.max(0, p2.timeSplit.bullet ?? 0)) / 2;
  const avgFlagPct = (Math.max(0, p1.flagPct ?? 0) + Math.max(0, p2.flagPct ?? 0)) / 2;
  const avgNightPct = (p1NightPct + p2NightPct) / 2;
  const avgTiltLosses = ((p1.worstTilt?.losses ?? 0) + (p2.worstTilt?.losses ?? 0)) / 2;

  const chaosScore = clampPct(
    0.3 * avgBullet +
      0.3 * avgFlagPct +
      0.2 * Math.min(100, avgNightPct * 2.5) +
      0.2 * Math.min(100, avgTiltLosses * 12),
  );

  const { label, summary } = resolvePairingLabelAndSummary(
    score,
    chaosScore,
    breakdown,
    sharedOpenings,
  );

  return {
    score,
    chaosScore,
    label,
    summary,
    breakdown,
    sharedOpenings,
  };
}

const MIN_MIDNIGHT_SAMPLE = 10;

function resolveTiltLoser(
  p1: ChessWrappedStats,
  p2: ChessWrappedStats,
): 'p1' | 'p2' | 'tie' | 'none' {
  const p1HasMidnightSample =
    p1.midnightGames >= MIN_MIDNIGHT_SAMPLE && p1.midnightWinRate !== null;
  const p2HasMidnightSample =
    p2.midnightGames >= MIN_MIDNIGHT_SAMPLE && p2.midnightWinRate !== null;
  const p1Tilt = p1.worstTilt?.losses ?? 0;
  const p2Tilt = p2.worstTilt?.losses ?? 0;

  if (p1HasMidnightSample && p2HasMidnightSample) {
    const r1 = p1.midnightWinRate!;
    const r2 = p2.midnightWinRate!;
    if (r1 < r2) return 'p1';
    if (r2 < r1) return 'p2';
    if (p1Tilt > p2Tilt) return 'p1';
    if (p2Tilt > p1Tilt) return 'p2';
    return 'tie';
  }

  if (p1Tilt === 0 && p2Tilt === 0 && p1.midnightGames === 0 && p2.midnightGames === 0) {
    return 'none';
  }

  return 'tie';
}

function resolveFlagKing(p1: ChessWrappedStats, p2: ChessWrappedStats): 'p1' | 'p2' | 'tie' {
  if (p1.flagWins > p2.flagWins) return 'p1';
  if (p2.flagWins > p1.flagWins) return 'p2';
  if (p1.flagPct > p2.flagPct) return 'p1';
  if (p2.flagPct > p1.flagPct) return 'p2';
  return 'tie';
}

function buildRivalryVerdict(params: {
  year: number;
  p1: ChessWrappedStats;
  p2: ChessWrappedStats;
  h2h: HeadToHeadSummary;
  hasSharedPlatform: boolean;
  eloLeader: 'p1' | 'p2' | 'tie';
  eloDiff: number;
  flagKing: 'p1' | 'p2' | 'tie';
  tiltLoser: 'p1' | 'p2' | 'tie' | 'none';
}): string {
  const { year, p1, p2, h2h, hasSharedPlatform, eloLeader, eloDiff, flagKing, tiltLoser } = params;

  const h2hClause =
    h2h.totalGames > 0
      ? `${p1.displayName} vs ${p2.displayName} stands at ${h2h.p1Wins}–${h2h.draws}–${h2h.p2Wins} across ${h2h.totalGames} direct ${year} games`
      : hasSharedPlatform
        ? `0 direct ${year} matches between ${p1.displayName} and ${p2.displayName} — virtual showdown decided by raw forensics`
        : `Cross-platform virtual showdown between ${p1.displayName} and ${p2.displayName} in ${year}`;

  const maxPeak = Math.max(p1.peakRating, p2.peakRating);
  const eloClause =
    eloLeader === 'tie'
      ? maxPeak === 0
        ? 'Both players unrated'
        : `Deadlocked at ${p1.peakRating} Peak ELO`
      : `${eloLeader === 'p1' ? p1.displayName : p2.displayName} holds the Peak ELO crown (+${eloDiff} ELO)`;

  const flagClause =
    flagKing === 'tie'
      ? `Clock-flagging honors split even`
      : `${flagKing === 'p1' ? p1.displayName : p2.displayName} reigns as Flag King`;

  const hasSufficientMidnightSample =
    p1.midnightGames >= MIN_MIDNIGHT_SAMPLE && p2.midnightGames >= MIN_MIDNIGHT_SAMPLE;
  const tiltClause =
    tiltLoser === 'none'
      ? `neither player logged midnight tilt damage`
      : tiltLoser === 'tie'
        ? hasSufficientMidnightSample
          ? `both share equal midnight tilt scars`
          : `insufficient midnight sample (<10 games) to call a 2 AM tilt loser`
        : `${tiltLoser === 'p1' ? p1.displayName : p2.displayName} tilts harder after midnight`;

  return `${h2hClause}. ${eloClause}; ${flagClause}, while ${tiltClause}.`;
}

/**
 * Computes full 2-Player Rivalry comparison metrics, Head-to-Head, Compatibility/Chaos,
 * Mutual Victims, category leaders, and official brutalist verdict.
 */
export function computeRivalryComparison(params: {
  year: number;
  p1: RivalryPlayerData;
  p2: RivalryPlayerData;
}): RivalryComparisonResult {
  const { year, p1, p2 } = params;

  const { h2h, hasSharedPlatform } = computeDirectHeadToHead(
    p1.opponents,
    { chessCom: p1.stats.chessComHandle, lichess: p1.stats.lichessHandle },
    p2.opponents,
    { chessCom: p2.stats.chessComHandle, lichess: p2.stats.lichessHandle },
  );

  const compatibility = computeCompatibilityScore(p1.stats, p2.stats);
  const mutualOpponents = findMutualOpponents(p1.opponents, p2.opponents);
  const mutualVictims = mutualOpponents.filter(
    (m) => m.p1Record.wins > m.p1Record.losses && m.p2Record.wins > m.p2Record.losses,
  );

  const eloLeader: 'p1' | 'p2' | 'tie' =
    p1.stats.peakRating > p2.stats.peakRating
      ? 'p1'
      : p2.stats.peakRating > p1.stats.peakRating
        ? 'p2'
        : 'tie';
  const eloDiff = Math.abs(p1.stats.peakRating - p2.stats.peakRating);

  const volumeLeader: 'p1' | 'p2' | 'tie' =
    p1.stats.totalGames > p2.stats.totalGames
      ? 'p1'
      : p2.stats.totalGames > p1.stats.totalGames
        ? 'p2'
        : 'tie';

  const tiltLoser = resolveTiltLoser(p1.stats, p2.stats);
  const flagKing = resolveFlagKing(p1.stats, p2.stats);
  const verdict = buildRivalryVerdict({
    year,
    p1: p1.stats,
    p2: p2.stats,
    h2h,
    hasSharedPlatform,
    eloLeader,
    eloDiff,
    flagKing,
    tiltLoser,
  });

  return {
    year,
    p1: p1.stats,
    p2: p2.stats,
    h2h,
    hasSharedPlatform,
    compatibility,
    mutualOpponents,
    mutualVictims,
    eloLeader,
    eloDiff,
    volumeLeader,
    tiltLoser,
    flagKing,
    verdict,
  };
}
