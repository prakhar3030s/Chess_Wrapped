import type {
  HeadToHeadSummary,
  MutualOpponentRecord,
  NormalizedGame,
  OpponentRecord,
  Platform,
  TimeClass,
} from '../types';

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
    if (!oppLower) continue;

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
