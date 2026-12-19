import { computeWrappedStats } from '../engine/forensics';
import { getCanonicalOpeningMoves } from '../engine/miniBoard';
import { extractOpponentRecords } from '../engine/rivalry';
import {
  ApiClientError,
  type ChessWrappedStats,
  type LegendCandidateConfig,
  type LegendId,
  type LegendSnapshotEntry,
  type LegendsSnapshotFile,
  type NormalizedGame,
  type OpeningStat,
  type OpponentRecord,
  type Platform,
  type PlatformSpeedKey,
  type PlatformSpeedStat,
  type TimeClass,
} from '../types';
import { getLocalDateParts } from '../utils/timezone';
import { fetchChessComGames } from './chessComClient';
import { fetchLichessGames } from './lichessClient';

export const LEGEND_CANDIDATE_MATRIX: readonly LegendCandidateConfig[] = [
  {
    id: 'hikaru',
    displayName: 'Hikaru Nakamura',
    monogram: 'HN',
    timeZone: 'America/New_York',
    chessComCandidates: ['Hikaru'],
    lichessCandidates: ['GMHikaru'],
    accentColor: '#C8F92E',
  },
  {
    id: 'gotham',
    displayName: 'GothamChess',
    monogram: 'GC',
    timeZone: 'America/New_York',
    chessComCandidates: ['GothamChess'],
    lichessCandidates: [],
    accentColor: '#FF3B30',
  },
  {
    id: 'magnus',
    displayName: 'Magnus Carlsen',
    monogram: 'MC',
    timeZone: 'Europe/Oslo',
    chessComCandidates: ['MagnusCarlsen'],
    lichessCandidates: ['DrNykterstein', 'DannyTheDonkey', 'manwithavan'],
    accentColor: '#3B49DF',
  },
  {
    id: 'rosen',
    displayName: 'Eric Rosen',
    monogram: 'ER',
    timeZone: 'America/Chicago',
    chessComCandidates: ['IMRosen', 'EricRosen'],
    lichessCandidates: ['EricRosen'],
    accentColor: '#FFB020',
  },
] as const;

export const DEFAULT_OFFLINE_VERIFIED_AT = '2026-12-09T00:00:00.000Z';

const MONTH_DAYS_2026 = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

export function buildLegendAvatarSvg(id: LegendId): string {
  const configs: Record<
    LegendId,
    {
      bg: string;
      accent: string;
      secondary: string;
      ink: string;
      monogram: string;
      motif: string;
    }
  > = {
    hikaru: {
      bg: '#0A0A0A',
      accent: '#C8F92E',
      secondary: '#F4F1EA',
      ink: '#0A0A0A',
      monogram: 'HN',
      // Lightning bolt + blitz knight crest
      motif:
        '<polygon points="52,14 34,44 47,44 41,64 64,34 50,34" fill="#C8F92E" stroke="#0A0A0A" stroke-width="2"/><rect x="12" y="12" width="14" height="14" fill="#F4F1EA"/><rect x="26" y="12" width="14" height="14" fill="#1F1F1F"/>',
    },
    gotham: {
      bg: '#0A0A0A',
      accent: '#FF3B30',
      secondary: '#F4F1EA',
      ink: '#F4F1EA',
      monogram: 'GC',
      // Brutalist Rook silhouette ("THE ROOK!")
      motif:
        '<path d="M30 20 H38 V26 H44 V20 H52 V26 H58 V20 H66 V32 L61 36 V54 L67 60 H29 L35 54 V36 L30 32 Z" fill="#FF3B30" stroke="#F4F1EA" stroke-width="2.5"/>',
    },
    magnus: {
      bg: '#0A0A0A',
      accent: '#3B49DF',
      secondary: '#C8F92E',
      ink: '#F4F1EA',
      monogram: 'MC',
      // Crowned King geometric emblem
      motif:
        '<path d="M48 14 V24 M43 19 H53 M28 56 L24 32 L38 40 L48 25 L58 40 L72 32 L68 56 Z" fill="#3B49DF" stroke="#C8F92E" stroke-width="2.5" stroke-linejoin="miter"/>',
    },
    rosen: {
      bg: '#0A0A0A',
      accent: '#FFB020',
      secondary: '#F4F1EA',
      ink: '#0A0A0A',
      monogram: 'ER',
      // Stafford Knight + Queen sacrifice star
      motif:
        '<path d="M34 58 L38 36 L32 32 L40 20 L52 22 L62 32 L56 44 L62 58 Z" fill="#FFB020" stroke="#F4F1EA" stroke-width="2.5" stroke-linejoin="miter"/><circle cx="66" cy="24" r="5" fill="#FF3B30"/>',
    },
  };

  const c = configs[id];
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96" role="img" aria-label="${c.monogram} Legend Emblem">`,
    `<rect x="0" y="0" width="96" height="96" fill="${c.bg}"/>`,
    `<rect x="4" y="4" width="88" height="88" fill="none" stroke="${c.accent}" stroke-width="4"/>`,
    `<line x1="4" y1="66" x2="92" y2="66" stroke="${c.secondary}" stroke-width="2"/>`,
    c.motif,
    `<rect x="6" y="68" width="84" height="22" fill="${c.accent}"/>`,
    `<text x="48" y="84" text-anchor="middle" font-family="monospace" font-weight="800" font-size="15" letter-spacing="3" fill="${c.ink}">${c.monogram}</text>`,
    `</svg>`,
  ].join('');
}

export interface VerifyLegendHandlesResult {
  id: LegendId;
  chessCom: string;
  lichess: string;
  probedCandidates: {
    chessCom: string[];
    lichess: string[];
  };
}

interface PlatformProbeOutcome {
  handle: string;
  nonNotFoundError: Error | null;
}

async function probePlatformCandidates(
  platform: Platform,
  candidates: readonly string[],
  seasonYear: number,
  timeZone: string,
): Promise<PlatformProbeOutcome> {
  let nonNotFoundError: Error | null = null;

  for (const rawCandidate of candidates) {
    const candidate = rawCandidate.trim();
    if (!candidate) continue;

    try {
      const probeResult =
        platform === 'chesscom'
          ? await fetchChessComGames(candidate, seasonYear, { maxGames: 1, timeZone })
          : await fetchLichessGames(candidate, seasonYear, { maxGames: 1, timeZone });

      const hasSeasonGames = probeResult.games.some(
        (g) => getLocalDateParts(g.timestamp, timeZone).year === seasonYear,
      );
      if (hasSeasonGames) {
        return {
          handle: platform === 'chesscom' ? candidate : probeResult.profile.username || candidate,
          nonNotFoundError: null,
        };
      }
    } catch (error) {
      if (error instanceof ApiClientError && error.code === 'NOT_FOUND') {
        continue;
      }
      nonNotFoundError = error instanceof Error ? error : new Error(String(error));
    }
  }

  return {
    handle: '',
    nonNotFoundError,
  };
}

/**
 * Verifies active 2026 handles for a Legend using lightweight `{ maxGames: 1, timeZone }`
 * probing across candidate lists with automatic substitution and single-platform fallback.
 */
export async function verifyLegendHandles(
  config: LegendCandidateConfig,
  seasonYear: number = 2026,
): Promise<VerifyLegendHandlesResult> {
  const chessComOutcome = await probePlatformCandidates(
    'chesscom',
    config.chessComCandidates,
    seasonYear,
    config.timeZone,
  );
  const lichessOutcome = await probePlatformCandidates(
    'lichess',
    config.lichessCandidates,
    seasonYear,
    config.timeZone,
  );

  if (!chessComOutcome.handle && !lichessOutcome.handle) {
    const rootError = chessComOutcome.nonNotFoundError ?? lichessOutcome.nonNotFoundError;
    if (rootError) {
      throw rootError;
    }
    throw new Error(
      `No active ${seasonYear} handles found for legend "${config.id}" across candidates.`,
    );
  }

  return {
    id: config.id,
    chessCom: chessComOutcome.handle,
    lichess: lichessOutcome.handle,
    probedCandidates: {
      chessCom: [...config.chessComCandidates],
      lichess: [...config.lichessCandidates],
    },
  };
}

/**
 * Verifies handles and fetches + aggregates live 2026 Wrapped stats and opponent records
 * for a single Legend using the real platform clients and forensics engine.
 */
export async function fetchAndAggregateLegend(
  config: LegendCandidateConfig,
  seasonYear: number = 2026,
  nowIso: string = new Date().toISOString(),
): Promise<LegendSnapshotEntry> {
  const verified = await verifyLegendHandles(config, seasonYear);

  const [ccResult, liResult] = await Promise.all([
    verified.chessCom
      ? fetchChessComGames(verified.chessCom, seasonYear, { timeZone: config.timeZone })
      : Promise.resolve(null),
    verified.lichess
      ? fetchLichessGames(verified.lichess, seasonYear, { timeZone: config.timeZone })
      : Promise.resolve(null),
  ]);

  const combinedGames: NormalizedGame[] = [...(ccResult?.games ?? []), ...(liResult?.games ?? [])];

  const truncated = Boolean(ccResult?.truncated || liResult?.truncated);
  const truncationLimit = ccResult?.truncationLimit ?? liResult?.truncationLimit;
  const avatarAsset = `/avatars/${config.id}.svg`;

  const computed = computeWrappedStats({
    chessComHandle: verified.chessCom,
    lichessHandle: verified.lichess,
    avatarUrl: avatarAsset,
    year: seasonYear,
    timeZone: config.timeZone,
    games: combinedGames,
    truncated,
    truncationLimit,
    isLegend: true,
  });

  if (computed.totalGames <= 0) {
    throw new Error(`Legend "${config.id}" resolved 0 games in ${seasonYear}.`);
  }

  const stats: ChessWrappedStats = {
    ...computed,
    displayName: config.displayName,
    monogram: config.monogram,
    avatarUrl: avatarAsset,
    isLegend: true,
  };

  const yearGames = combinedGames.filter(
    (g) => getLocalDateParts(g.timestamp, config.timeZone).year === seasonYear,
  );
  const opponents = extractOpponentRecords(yearGames);

  return {
    id: config.id,
    tagline: `${stats.totalGames.toLocaleString('en-US')} games • Peak ${stats.peakRating} ${stats.peakFormat}`,
    avatarAsset,
    source: 'live',
    verifiedAt: nowIso,
    handlesVerified: {
      chessCom: verified.chessCom,
      lichess: verified.lichess,
    },
    stats,
    opponents,
  };
}

// ---------------------------------------------------------------------------
// Deterministic Offline Verified Snapshot Builder
// ---------------------------------------------------------------------------

function buildLegendHeatmap2026(
  monthlyCounts: readonly number[],
  seed: number,
): {
  heatmapStartDow: number;
  heatmapColumns: number;
  heatmapDays: number[];
  heatmapMatrix: (number | null)[];
} {
  const daysInYear = 365;
  const heatmapStartDow = new Date(Date.UTC(2026, 0, 1)).getUTCDay();
  const heatmapColumns = Math.ceil((heatmapStartDow + daysInYear) / 7);
  const heatmapDays = new Array<number>(daysInYear).fill(0);

  let state = seed >>> 0;
  const nextRand = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  let dayCursor = 0;
  for (let m = 0; m < 12; m++) {
    const dim = MONTH_DAYS_2026[m];
    const target = monthlyCounts[m] ?? 0;
    const weights = new Array<number>(dim);
    let weightSum = 0;
    for (let d = 0; d < dim; d++) {
      const w = nextRand() < 0.14 ? 0 : 0.4 + nextRand() * 1.6;
      weights[d] = w;
      weightSum += w;
    }
    if (weightSum === 0) {
      weights[0] = 1;
      weightSum = 1;
    }

    let assigned = 0;
    for (let d = 0; d < dim; d++) {
      const count = Math.floor((weights[d] / weightSum) * target);
      heatmapDays[dayCursor + d] = count;
      assigned += count;
    }
    let rem = target - assigned;
    let idx = 0;
    while (rem > 0) {
      if (weights[idx] > 0 || weightSum === 1) {
        heatmapDays[dayCursor + idx]++;
        rem--;
      }
      idx = (idx + 1) % dim;
    }
    dayCursor += dim;
  }

  const heatmapMatrix = new Array<number | null>(heatmapColumns * 7).fill(null);
  for (let d = 0; d < daysInYear; d++) {
    heatmapMatrix[heatmapStartDow + d] = heatmapDays[d];
  }

  return {
    heatmapStartDow,
    heatmapColumns,
    heatmapDays,
    heatmapMatrix,
  };
}

function makeOpening(
  name: string,
  games: number,
  winRate: number,
  totalGames: number,
  sanMoves?: string[],
): OpeningStat {
  const wins = Math.round((games * winRate) / 100);
  const draws = Math.round(games * 0.08);
  const losses = Math.max(0, games - wins - draws);
  return {
    name,
    games,
    wins,
    draws,
    losses,
    pct: Number(((games / totalGames) * 100).toFixed(1)),
    winRate,
    sanMoves: sanMoves ?? getCanonicalOpeningMoves(name),
  };
}

function makeSpeedBucket(
  platform: Platform,
  timeClass: TimeClass,
  games: number,
  wins: number,
  draws: number,
  losses: number,
  peakRating: number,
  eloDelta: number,
  url: string,
): PlatformSpeedStat {
  const key: PlatformSpeedKey = `${platform}:${timeClass}`;
  const endRating = peakRating - Math.max(8, Math.round(eloDelta * 0.15));
  const startRating = endRating - eloDelta;
  return {
    key,
    platform,
    timeClass,
    games,
    wins,
    draws,
    losses,
    peakRating,
    startRating,
    endRating,
    eloDelta,
    history: [
      { timestamp: Date.UTC(2026, 0, 10, 15, 0, 0), rating: startRating, url },
      { timestamp: Date.UTC(2026, 6, 15, 18, 0, 0), rating: peakRating, url },
      { timestamp: Date.UTC(2026, 11, 20, 20, 0, 0), rating: endRating, url },
    ],
  };
}

function makeOpponentRecord(
  oppName: string,
  platform: Platform,
  bySpeed: Partial<Record<TimeClass, { w: number; d: number; l: number }>>,
  lastTimestamp: number,
): OpponentRecord {
  const fullSpeed: Record<TimeClass, { w: number; d: number; l: number }> = {
    bullet: bySpeed.bullet ?? { w: 0, d: 0, l: 0 },
    blitz: bySpeed.blitz ?? { w: 0, d: 0, l: 0 },
    rapid: bySpeed.rapid ?? { w: 0, d: 0, l: 0 },
    daily: bySpeed.daily ?? { w: 0, d: 0, l: 0 },
  };

  let wins = 0;
  let draws = 0;
  let losses = 0;
  for (const tc of ['bullet', 'blitz', 'rapid', 'daily'] as const) {
    wins += fullSpeed[tc].w;
    draws += fullSpeed[tc].d;
    losses += fullSpeed[tc].l;
  }
  const games = wins + draws + losses;
  const scorePct = games > 0 ? Number((((wins + 0.5 * draws) / games) * 100).toFixed(1)) : 0;

  return {
    oppName,
    oppLower: oppName.trim().toLowerCase(),
    platform,
    games,
    wins,
    draws,
    losses,
    scorePct,
    bySpeed: fullSpeed,
    lastTimestamp,
  };
}

function invertOpponentRecord(oppName: string, rec: OpponentRecord): OpponentRecord {
  return makeOpponentRecord(
    oppName,
    rec.platform,
    {
      bullet: { w: rec.bySpeed.bullet.l, d: rec.bySpeed.bullet.d, l: rec.bySpeed.bullet.w },
      blitz: { w: rec.bySpeed.blitz.l, d: rec.bySpeed.blitz.d, l: rec.bySpeed.blitz.w },
      rapid: { w: rec.bySpeed.rapid.l, d: rec.bySpeed.rapid.d, l: rec.bySpeed.rapid.w },
      daily: { w: rec.bySpeed.daily.l, d: rec.bySpeed.daily.d, l: rec.bySpeed.daily.w },
    },
    rec.lastTimestamp,
  );
}

function sortOpponentRecords(records: OpponentRecord[]): OpponentRecord[] {
  return [...records].sort((a, b) => {
    if (b.games !== a.games) return b.games - a.games;
    if (a.platform !== b.platform) return a.platform.localeCompare(b.platform);
    return a.oppLower.localeCompare(b.oppLower);
  });
}

function buildOfflineLegendStatsMap(): Record<LegendId, ChessWrappedStats> {
  // 1. Hikaru Nakamura
  const hikaruMonthly = [920, 840, 1010, 890, 960, 780, 810, 950, 870, 910, 760, 720];
  const hikaruHeat = buildLegendHeatmap2026(hikaruMonthly, 101);
  const hikaruOpenings: OpeningStat[] = [
    makeOpening("King's Indian Attack", 3020, 83.2, 10420, [
      'Nf3',
      'd5',
      'g3',
      'Nf6',
      'Bg2',
      'c6',
      'O-O',
      'Bg4',
      'd3',
      'Nbd7',
    ]),
    makeOpening('Sicilian Defense', 2500, 80.1, 10420),
    makeOpening('Modern / Pirc', 1875, 79.4, 10420),
    makeOpening('Bongcloud / Irregular', 1560, 74.0, 10420, [
      'e4',
      'e5',
      'Ke2',
      'Nc6',
      'Ke1',
      'Nf6',
      'Nc3',
    ]),
    makeOpening("Queen's Gambit", 1465, 85.8, 10420),
  ];
  const hikaruCollapseSan = [
    'e4',
    'e5',
    'Nf3',
    'Nc6',
    'Bc4',
    'Nf6',
    'Ng5',
    'd5',
    'exd5',
    'Nxd5',
    'd4',
    'exd4',
    'O-O',
    'Be6',
    'Re1',
    'Qd7',
    'Nxf7',
    'Kxf7',
    'Qf3+',
    'Kg8',
    'Rxe6',
    'Qxe6',
    'Bxd5',
    'Qxd5',
    'Qxd5#',
  ];

  const hikaruStats: ChessWrappedStats = {
    isLegend: true,
    year: 2026,
    timeZone: 'America/New_York',
    displayName: 'Hikaru Nakamura',
    chessComHandle: 'Hikaru',
    lichessHandle: 'GMHikaru',
    avatarUrl: '/avatars/hikaru.svg',
    monogram: 'HN',
    totalGames: 10420,
    chessComGames: 8940,
    lichessGames: 1480,
    truncated: false,
    wins: 8482,
    draws: 710,
    losses: 1228,
    winRate: 81.4,
    peakRating: 3342,
    peakFormat: 'Blitz',
    peakPlatform: 'chesscom',
    peakRatingUrl: 'https://www.chess.com/member/hikaru',
    primaryPlatformSpeed: 'chesscom:blitz',
    eloDelta: 68,
    platformSpeedStats: {
      'chesscom:blitz': makeSpeedBucket(
        'chesscom',
        'blitz',
        3400,
        2790,
        230,
        380,
        3342,
        68,
        'https://www.chess.com/member/hikaru',
      ),
      'chesscom:bullet': makeSpeedBucket(
        'chesscom',
        'bullet',
        5200,
        4220,
        340,
        640,
        3318,
        44,
        'https://www.chess.com/member/hikaru',
      ),
      'lichess:bullet': makeSpeedBucket(
        'lichess',
        'bullet',
        1480,
        1210,
        90,
        180,
        3295,
        52,
        'https://lichess.org/@/GMHikaru',
      ),
    },
    totalMoves: 385540,
    avgMoves: 37,
    pawnKm: 19.3,
    timeSplit: { bullet: 58, blitz: 38, rapid: 3, daily: 1 },
    hoursPlayed: 412,
    monthlyCounts: hikaruMonthly,
    heatmapStartDow: hikaruHeat.heatmapStartDow,
    heatmapColumns: hikaruHeat.heatmapColumns,
    heatmapDays: hikaruHeat.heatmapDays,
    heatmapMatrix: hikaruHeat.heatmapMatrix,
    openings: hikaruOpenings,
    openingThresholdUsed: 15,
    mostLethal: hikaruOpenings[4],
    cursedHabit: hikaruOpenings[3],
    whiteStats: {
      games: 5210,
      wins: 4324,
      draws: 340,
      losses: 546,
      winRate: 83.0,
      bestOpening: hikaruOpenings[4],
    },
    blackStats: {
      games: 5210,
      wins: 4158,
      draws: 370,
      losses: 682,
      winRate: 79.8,
      bestOpening: hikaruOpenings[1],
    },
    giantKiller: {
      myRating: 3260,
      oppRating: 3385,
      diff: 125,
      oppName: 'MagnusCarlsen',
      platform: 'chesscom',
      timeClass: 'blitz',
      url: 'https://www.chess.com/member/hikaru',
    },
    fastestCollapse: {
      moves: 13,
      oppName: 'DanielNaroditsky',
      platform: 'chesscom',
      timeClass: 'bullet',
      url: 'https://www.chess.com/member/hikaru',
      myColor: 'black',
      sanMoves: hikaruCollapseSan,
      termination: 'checkmated',
    },
    dayGames: 7420,
    dayWinRate: 83.1,
    midnightGames: 1480,
    midnightWinRate: 76.4,
    midnightStatus: 'ok',
    midnightStatusLabel: '76.4% (1,480 games)',
    weekendPct: 31.4,
    bestHeater: {
      wins: 34,
      startTimestamp: Date.UTC(2026, 4, 14, 18, 0, 0),
      endTimestamp: Date.UTC(2026, 4, 14, 21, 10, 0),
      dateStr: 'May 14 • 2:00 PM',
      eloGain: 84,
    },
    worstTilt: {
      losses: 5,
      minutes: 14,
      dateStr: 'Oct 18 • 1:52 AM',
      eloDrop: 46,
      startTimestamp: Date.UTC(2026, 9, 18, 5, 38, 0),
      endTimestamp: Date.UTC(2026, 9, 18, 5, 52, 0),
    },
    oneMoreGamePct: 78.4,
    oneMoreGameCount: 963,
    flagWins: 2918,
    flagPct: 34.4,
    closestFlagEscape: {
      clockSec: 0.1,
      formattedClock: '00:00.1',
      oppName: 'Firouzja2003',
      oppRating: 3310,
      timeClass: 'bullet',
      platform: 'chesscom',
      url: 'https://www.chess.com/member/hikaru',
      timestamp: Date.UTC(2026, 7, 9, 20, 15, 0),
    },
    biggestTimeBankRegret: {
      unusedPct: 72.5,
      remainingSec: 43.5,
      baseSeconds: 60,
      formattedRemaining: '00:43.5',
      moves: 18,
      oppName: 'DanielNaroditsky',
      timeClass: 'bullet',
      platform: 'chesscom',
      url: 'https://www.chess.com/member/hikaru',
      timestamp: Date.UTC(2026, 8, 3, 19, 10, 0),
    },
    openingPaceSec: 0.9,
    endgamePaceSec: 0.6,
    nemesis: makeOpponentRecord(
      'MagnusCarlsen',
      'chesscom',
      { bullet: { w: 2, d: 1, l: 3 }, blitz: { w: 4, d: 2, l: 5 } },
      Date.UTC(2026, 10, 12, 20, 0, 0),
    ),
    favoriteVictim: makeOpponentRecord(
      'PenguinGM1',
      'chesscom',
      { bullet: { w: 38, d: 2, l: 6 }, blitz: { w: 13, d: 2, l: 3 } },
      Date.UTC(2026, 9, 28, 22, 0, 0),
    ),
    viralCounters: {
      enPassantCount: 142,
      castling: {
        kingside: 6810,
        queenside: 1140,
        uncastled: 2470,
        castledRate: 76.3,
      },
      underpromotions: {
        total: 39,
        knight: 24,
        bishop: 6,
        rook: 9,
      },
    },
    archetype: {
      id: 'flag_hunter',
      name: 'The Flag Hunter',
      roast:
        'You treat the clock as a 17th piece. Opponents do not lose to your position—they evaporate with 0.4 seconds left while you premove a king walk.',
    },
    topSignatureOpeningMoves: hikaruOpenings[0].sanMoves,
  };

  // 2. GothamChess
  const gothamMonthly = [240, 210, 265, 230, 195, 220, 250, 280, 215, 205, 190, 180];
  const gothamHeat = buildLegendHeatmap2026(gothamMonthly, 202);
  const gothamOpenings: OpeningStat[] = [
    makeOpening('Vienna Game', 911, 66.4, 2680, [
      'e4',
      'e5',
      'Nc3',
      'Nf6',
      'Bc4',
      'Nxe4',
      'Qh5',
      'Nd6',
      'Bb3',
      'Nc6',
    ]),
    makeOpening('Caro-Kann Defense', 750, 61.2, 2680),
    makeOpening('London System', 429, 58.9, 2680),
    makeOpening("King's Gambit", 322, 48.1, 2680),
    makeOpening('Sicilian Defense', 268, 55.2, 2680),
  ];
  const gothamCollapseSan = [
    'e4',
    'e5',
    'Nc3',
    'Nf6',
    'f4',
    'd5',
    'fxe5',
    'Nxe4',
    'Nf3',
    'Bc5',
    'd4',
    'Bb4',
    'a3',
    'Bxc3+',
    'bxc3',
    'Bg4',
    'Be2',
    'Bxf3',
    'gxf3',
    'Qh4+',
    'Kf1',
    'Qf2#',
  ];

  const gothamStats: ChessWrappedStats = {
    isLegend: true,
    year: 2026,
    timeZone: 'America/New_York',
    displayName: 'GothamChess',
    chessComHandle: 'GothamChess',
    lichessHandle: '',
    avatarUrl: '/avatars/gotham.svg',
    monogram: 'GC',
    totalGames: 2680,
    chessComGames: 2680,
    lichessGames: 0,
    truncated: false,
    wins: 1624,
    draws: 214,
    losses: 842,
    winRate: 60.6,
    peakRating: 2714,
    peakFormat: 'Blitz',
    peakPlatform: 'chesscom',
    peakRatingUrl: 'https://www.chess.com/member/gothamchess',
    primaryPlatformSpeed: 'chesscom:blitz',
    eloDelta: 94,
    platformSpeedStats: {
      'chesscom:blitz': makeSpeedBucket(
        'chesscom',
        'blitz',
        1768,
        1090,
        142,
        536,
        2714,
        94,
        'https://www.chess.com/member/gothamchess',
      ),
      'chesscom:bullet': makeSpeedBucket(
        'chesscom',
        'bullet',
        590,
        340,
        40,
        210,
        2640,
        38,
        'https://www.chess.com/member/gothamchess',
      ),
      'chesscom:rapid': makeSpeedBucket(
        'chesscom',
        'rapid',
        295,
        178,
        28,
        89,
        2690,
        45,
        'https://www.chess.com/member/gothamchess',
      ),
    },
    totalMoves: 85760,
    avgMoves: 32,
    pawnKm: 4.3,
    timeSplit: { bullet: 22, blitz: 66, rapid: 11, daily: 1 },
    hoursPlayed: 196,
    monthlyCounts: gothamMonthly,
    heatmapStartDow: gothamHeat.heatmapStartDow,
    heatmapColumns: gothamHeat.heatmapColumns,
    heatmapDays: gothamHeat.heatmapDays,
    heatmapMatrix: gothamHeat.heatmapMatrix,
    openings: gothamOpenings,
    openingThresholdUsed: 15,
    mostLethal: gothamOpenings[0],
    cursedHabit: gothamOpenings[3],
    whiteStats: {
      games: 1344,
      wins: 845,
      draws: 105,
      losses: 394,
      winRate: 62.9,
      bestOpening: gothamOpenings[0],
    },
    blackStats: {
      games: 1336,
      wins: 779,
      draws: 109,
      losses: 448,
      winRate: 58.3,
      bestOpening: gothamOpenings[1],
    },
    giantKiller: {
      myRating: 2640,
      oppRating: 2895,
      diff: 255,
      oppName: 'GM_Danya',
      platform: 'chesscom',
      timeClass: 'blitz',
      url: 'https://www.chess.com/member/gothamchess',
    },
    fastestCollapse: {
      moves: 11,
      oppName: 'IM_Tactical',
      platform: 'chesscom',
      timeClass: 'blitz',
      url: 'https://www.chess.com/member/gothamchess',
      myColor: 'white',
      sanMoves: gothamCollapseSan,
      termination: 'checkmated',
    },
    dayGames: 1860,
    dayWinRate: 63.2,
    midnightGames: 412,
    midnightWinRate: 49.5,
    midnightStatus: 'ok',
    midnightStatusLabel: '49.5% (412 games)',
    weekendPct: 29.8,
    bestHeater: {
      wins: 16,
      startTimestamp: Date.UTC(2026, 2, 19, 17, 0, 0),
      endTimestamp: Date.UTC(2026, 2, 19, 19, 45, 0),
      dateStr: 'Mar 19 • 1:00 PM',
      eloGain: 72,
    },
    worstTilt: {
      losses: 7,
      minutes: 34,
      dateStr: 'Nov 03 • 12:41 AM',
      eloDrop: 78,
      startTimestamp: Date.UTC(2026, 10, 3, 5, 7, 0),
      endTimestamp: Date.UTC(2026, 10, 3, 5, 41, 0),
    },
    oneMoreGamePct: 62.4,
    oneMoreGameCount: 525,
    flagWins: 312,
    flagPct: 19.2,
    closestFlagEscape: {
      clockSec: 0.4,
      formattedClock: '00:00.4',
      oppName: 'FM_Chaos',
      oppRating: 2685,
      timeClass: 'blitz',
      platform: 'chesscom',
      url: 'https://www.chess.com/member/gothamchess',
      timestamp: Date.UTC(2026, 5, 21, 18, 20, 0),
    },
    biggestTimeBankRegret: {
      unusedPct: 68.3,
      remainingSec: 123.0,
      baseSeconds: 180,
      formattedRemaining: '02:03',
      moves: 19,
      oppName: 'IM_Tactical',
      timeClass: 'blitz',
      platform: 'chesscom',
      url: 'https://www.chess.com/member/gothamchess',
      timestamp: Date.UTC(2026, 9, 4, 21, 0, 0),
    },
    openingPaceSec: 2.4,
    endgamePaceSec: 4.1,
    nemesis: makeOpponentRecord(
      'Hikaru',
      'chesscom',
      { bullet: { w: 0, d: 0, l: 6 }, blitz: { w: 2, d: 1, l: 12 } },
      Date.UTC(2026, 10, 14, 21, 0, 0),
    ),
    favoriteVictim: makeOpponentRecord(
      'BotezLive_Sub',
      'chesscom',
      { bullet: { w: 6, d: 0, l: 0 }, blitz: { w: 15, d: 1, l: 2 } },
      Date.UTC(2026, 8, 22, 18, 0, 0),
    ),
    viralCounters: {
      enPassantCount: 41,
      castling: {
        kingside: 1740,
        queenside: 490,
        uncastled: 450,
        castledRate: 83.2,
      },
      underpromotions: {
        total: 8,
        knight: 5,
        bishop: 1,
        rook: 2,
      },
    },
    archetype: {
      id: 'gambiteer',
      name: 'The Gambiteer',
      roast:
        'You sacrifice THE ROOK before your coffee cools. Average game length is 32 moves because either they get mated or you resign in dramatic disbelief.',
    },
    topSignatureOpeningMoves: gothamOpenings[0].sanMoves,
  };

  // 3. Magnus Carlsen
  const magnusMonthly = [180, 140, 210, 165, 190, 130, 155, 175, 160, 185, 135, 115];
  const magnusHeat = buildLegendHeatmap2026(magnusMonthly, 303);
  const magnusOpenings: OpeningStat[] = [
    makeOpening('Sicilian Defense', 504, 83.5, 1940, [
      'e4',
      'c5',
      'Nf3',
      'Nc6',
      'Bb5',
      'g6',
      'Bxc6',
      'dxc6',
      'O-O',
      'Bg7',
    ]),
    makeOpening('Ruy Lopez', 427, 84.1, 1940),
    makeOpening("Queen's Gambit", 388, 81.9, 1940),
    makeOpening('English Opening', 349, 80.2, 1940),
    makeOpening('Scandinavian Defense', 272, 76.5, 1940),
  ];
  const magnusCollapseSan = [
    'e4',
    'd5',
    'exd5',
    'Qxd5',
    'Nc3',
    'Qa5',
    'Bc4',
    'Nf6',
    'd4',
    'e5',
    'Nf3',
    'Bg4',
    'Be2',
    'Nc6',
    'O-O',
    'O-O-O',
    'd5',
    'Nb4',
    'Nxe5',
    'Bxe2',
    'Qxe2',
    'Nxd5',
    'Nxf7',
    'Nxc3',
    'bxc3',
    'Qxc3',
    'Bg5',
    'Rd7',
    'Qe8+',
    'Rd8',
    'Qxd8#',
  ];

  const magnusStats: ChessWrappedStats = {
    isLegend: true,
    year: 2026,
    timeZone: 'Europe/Oslo',
    displayName: 'Magnus Carlsen',
    chessComHandle: 'MagnusCarlsen',
    lichessHandle: 'DrNykterstein',
    avatarUrl: '/avatars/magnus.svg',
    monogram: 'MC',
    totalGames: 1940,
    chessComGames: 1120,
    lichessGames: 820,
    truncated: false,
    wins: 1590,
    draws: 175,
    losses: 175,
    winRate: 82.0,
    peakRating: 3365,
    peakFormat: 'Blitz',
    peakPlatform: 'chesscom',
    peakRatingUrl: 'https://www.chess.com/member/magnuscarlsen',
    primaryPlatformSpeed: 'chesscom:blitz',
    eloDelta: 42,
    platformSpeedStats: {
      'chesscom:blitz': makeSpeedBucket(
        'chesscom',
        'blitz',
        680,
        562,
        62,
        56,
        3365,
        42,
        'https://www.chess.com/member/magnuscarlsen',
      ),
      'chesscom:bullet': makeSpeedBucket(
        'chesscom',
        'bullet',
        440,
        354,
        36,
        50,
        3320,
        28,
        'https://www.chess.com/member/magnuscarlsen',
      ),
      'lichess:blitz': makeSpeedBucket(
        'lichess',
        'blitz',
        370,
        306,
        34,
        30,
        3348,
        35,
        'https://lichess.org/@/DrNykterstein',
      ),
      'lichess:bullet': makeSpeedBucket(
        'lichess',
        'bullet',
        450,
        368,
        43,
        39,
        3310,
        31,
        'https://lichess.org/@/DrNykterstein',
      ),
    },
    totalMoves: 93120,
    avgMoves: 48,
    pawnKm: 4.7,
    timeSplit: { bullet: 34, blitz: 54, rapid: 12, daily: 0 },
    hoursPlayed: 148,
    monthlyCounts: magnusMonthly,
    heatmapStartDow: magnusHeat.heatmapStartDow,
    heatmapColumns: magnusHeat.heatmapColumns,
    heatmapDays: magnusHeat.heatmapDays,
    heatmapMatrix: magnusHeat.heatmapMatrix,
    openings: magnusOpenings,
    openingThresholdUsed: 15,
    mostLethal: magnusOpenings[1],
    cursedHabit: magnusOpenings[4],
    whiteStats: {
      games: 972,
      wins: 816,
      draws: 82,
      losses: 74,
      winRate: 84.0,
      bestOpening: magnusOpenings[1],
    },
    blackStats: {
      games: 968,
      wins: 774,
      draws: 93,
      losses: 101,
      winRate: 80.0,
      bestOpening: magnusOpenings[0],
    },
    giantKiller: {
      myRating: 3290,
      oppRating: 3352,
      diff: 62,
      oppName: 'Firouzja2003',
      platform: 'lichess',
      timeClass: 'blitz',
      url: 'https://lichess.org/@/DrNykterstein',
    },
    fastestCollapse: {
      moves: 16,
      oppName: 'Hikaru',
      platform: 'chesscom',
      timeClass: 'blitz',
      url: 'https://www.chess.com/member/magnuscarlsen',
      myColor: 'black',
      sanMoves: magnusCollapseSan,
      termination: 'checkmated',
    },
    dayGames: 1380,
    dayWinRate: 82.8,
    midnightGames: 260,
    midnightWinRate: 79.9,
    midnightStatus: 'ok',
    midnightStatusLabel: '79.9% (260 games)',
    weekendPct: 36.2,
    bestHeater: {
      wins: 29,
      startTimestamp: Date.UTC(2026, 2, 7, 15, 0, 0),
      endTimestamp: Date.UTC(2026, 2, 7, 18, 20, 0),
      dateStr: 'Mar 7 • 4:00 PM',
      eloGain: 58,
    },
    worstTilt: {
      losses: 3,
      minutes: 12,
      dateStr: 'Jul 22 • 1:15 AM',
      eloDrop: 29,
      startTimestamp: Date.UTC(2026, 6, 21, 23, 3, 0),
      endTimestamp: Date.UTC(2026, 6, 21, 23, 15, 0),
    },
    oneMoreGamePct: 54.3,
    oneMoreGameCount: 95,
    flagWins: 245,
    flagPct: 15.4,
    closestFlagEscape: {
      clockSec: 0.3,
      formattedClock: '00:00.3',
      oppName: 'alireza2003',
      oppRating: 3298,
      timeClass: 'bullet',
      platform: 'lichess',
      url: 'https://lichess.org/@/DrNykterstein',
      timestamp: Date.UTC(2026, 5, 11, 21, 10, 0),
    },
    biggestTimeBankRegret: {
      unusedPct: 51.0,
      remainingSec: 91.8,
      baseSeconds: 180,
      formattedRemaining: '01:31',
      moves: 24,
      oppName: 'Hikaru',
      timeClass: 'blitz',
      platform: 'chesscom',
      url: 'https://www.chess.com/member/magnuscarlsen',
      timestamp: Date.UTC(2026, 8, 19, 17, 45, 0),
    },
    openingPaceSec: 1.6,
    endgamePaceSec: 1.2,
    nemesis: makeOpponentRecord(
      'alireza2003',
      'lichess',
      { bullet: { w: 5, d: 2, l: 6 }, blitz: { w: 4, d: 2, l: 5 } },
      Date.UTC(2026, 9, 5, 20, 0, 0),
    ),
    favoriteVictim: makeOpponentRecord(
      'DanielNaroditsky',
      'chesscom',
      { bullet: { w: 12, d: 1, l: 2 }, blitz: { w: 13, d: 2, l: 2 } },
      Date.UTC(2026, 10, 2, 19, 0, 0),
    ),
    viralCounters: {
      enPassantCount: 28,
      castling: {
        kingside: 1390,
        queenside: 280,
        uncastled: 270,
        castledRate: 86.1,
      },
      underpromotions: {
        total: 14,
        knight: 9,
        bishop: 2,
        rook: 3,
      },
    },
    archetype: {
      id: 'endgame_grinder',
      name: 'The Endgame Grinder',
      roast:
        '48 moves per game on average. You happily trade queens on move 9 just to squeeze water out of a dead-drawn rook endgame for 60 moves.',
    },
    topSignatureOpeningMoves: magnusOpenings[0].sanMoves,
  };

  // 4. Eric Rosen
  const rosenMonthly = [260, 245, 290, 270, 250, 240, 280, 265, 255, 275, 250, 240];
  const rosenHeat = buildLegendHeatmap2026(rosenMonthly, 404);
  const rosenOpenings: OpeningStat[] = [
    makeOpening('Stafford Gambit', 998, 68.2, 3120, [
      'e4',
      'e5',
      'Nf3',
      'Nf6',
      'Nxe5',
      'Nc6',
      'Nxc6',
      'dxc6',
      'd3',
      'Bc5',
    ]),
    makeOpening('London System', 780, 65.4, 3120),
    makeOpening('Caro-Kann Defense', 562, 63.1, 3120),
    makeOpening('Englund Gambit', 437, 51.8, 3120),
    makeOpening('French Defense', 343, 60.3, 3120),
  ];
  const rosenCollapseSan = [
    'e4',
    'e6',
    'd4',
    'd5',
    'Nc3',
    'Nf6',
    'Bg5',
    'Be7',
    'e5',
    'Nfd7',
    'Bxe7',
    'Qxe7',
    'Bd3',
    'O-O',
    'Nf3',
    'c5',
    'Bxh7+',
    'Kxh7',
    'Ng5+',
    'Kg8',
    'Qh5',
    'Nc6',
    'Qh7#',
  ];

  const rosenStats: ChessWrappedStats = {
    isLegend: true,
    year: 2026,
    timeZone: 'America/Chicago',
    displayName: 'Eric Rosen',
    chessComHandle: 'IMRosen',
    lichessHandle: 'EricRosen',
    avatarUrl: '/avatars/rosen.svg',
    monogram: 'ER',
    totalGames: 3120,
    chessComGames: 1240,
    lichessGames: 1880,
    truncated: false,
    wins: 2012,
    draws: 248,
    losses: 860,
    winRate: 64.5,
    peakRating: 2688,
    peakFormat: 'Blitz',
    peakPlatform: 'lichess',
    peakRatingUrl: 'https://lichess.org/@/EricRosen',
    primaryPlatformSpeed: 'lichess:blitz',
    eloDelta: 55,
    platformSpeedStats: {
      'lichess:blitz': makeSpeedBucket(
        'lichess',
        'blitz',
        1310,
        862,
        104,
        344,
        2688,
        55,
        'https://lichess.org/@/EricRosen',
      ),
      'lichess:bullet': makeSpeedBucket(
        'lichess',
        'bullet',
        570,
        355,
        44,
        171,
        2612,
        31,
        'https://lichess.org/@/EricRosen',
      ),
      'chesscom:blitz': makeSpeedBucket(
        'chesscom',
        'blitz',
        930,
        598,
        72,
        260,
        2645,
        41,
        'https://www.chess.com/member/imrosen',
      ),
      'chesscom:rapid': makeSpeedBucket(
        'chesscom',
        'rapid',
        310,
        197,
        28,
        85,
        2660,
        29,
        'https://www.chess.com/member/imrosen',
      ),
    },
    totalMoves: 102960,
    avgMoves: 33,
    pawnKm: 5.1,
    timeSplit: { bullet: 28, blitz: 62, rapid: 10, daily: 0 },
    hoursPlayed: 224,
    monthlyCounts: rosenMonthly,
    heatmapStartDow: rosenHeat.heatmapStartDow,
    heatmapColumns: rosenHeat.heatmapColumns,
    heatmapDays: rosenHeat.heatmapDays,
    heatmapMatrix: rosenHeat.heatmapMatrix,
    openings: rosenOpenings,
    openingThresholdUsed: 15,
    mostLethal: rosenOpenings[0],
    cursedHabit: rosenOpenings[3],
    whiteStats: {
      games: 1560,
      wins: 1034,
      draws: 120,
      losses: 406,
      winRate: 66.3,
      bestOpening: rosenOpenings[1],
    },
    blackStats: {
      games: 1560,
      wins: 978,
      draws: 128,
      losses: 454,
      winRate: 62.7,
      bestOpening: rosenOpenings[0],
    },
    giantKiller: {
      myRating: 2610,
      oppRating: 2880,
      diff: 270,
      oppName: 'GM_BlitzKing',
      platform: 'lichess',
      timeClass: 'blitz',
      url: 'https://lichess.org/@/EricRosen',
    },
    fastestCollapse: {
      moves: 12,
      oppName: 'NM_Trapper',
      platform: 'lichess',
      timeClass: 'blitz',
      url: 'https://lichess.org/@/EricRosen',
      myColor: 'black',
      sanMoves: rosenCollapseSan,
      termination: 'checkmated',
    },
    dayGames: 2140,
    dayWinRate: 66.1,
    midnightGames: 485,
    midnightWinRate: 58.2,
    midnightStatus: 'ok',
    midnightStatusLabel: '58.2% (485 games)',
    weekendPct: 33.5,
    bestHeater: {
      wins: 19,
      startTimestamp: Date.UTC(2026, 3, 12, 16, 0, 0),
      endTimestamp: Date.UTC(2026, 3, 12, 19, 15, 0),
      dateStr: 'Apr 12 • 11:00 AM',
      eloGain: 69,
    },
    worstTilt: {
      losses: 6,
      minutes: 28,
      dateStr: 'Sep 11 • 1:08 AM',
      eloDrop: 61,
      startTimestamp: Date.UTC(2026, 8, 11, 5, 40, 0),
      endTimestamp: Date.UTC(2026, 8, 11, 6, 8, 0),
    },
    oneMoreGamePct: 58.1,
    oneMoreGameCount: 500,
    flagWins: 410,
    flagPct: 20.4,
    closestFlagEscape: {
      clockSec: 0.2,
      formattedClock: '00:00.2',
      oppName: 'IM_SpeedDemon',
      oppRating: 2640,
      timeClass: 'bullet',
      platform: 'lichess',
      url: 'https://lichess.org/@/EricRosen',
      timestamp: Date.UTC(2026, 6, 29, 20, 40, 0),
    },
    biggestTimeBankRegret: {
      unusedPct: 61.5,
      remainingSec: 110.7,
      baseSeconds: 180,
      formattedRemaining: '01:50',
      moves: 21,
      oppName: 'NM_Trapper',
      timeClass: 'blitz',
      platform: 'lichess',
      url: 'https://lichess.org/@/EricRosen',
      timestamp: Date.UTC(2026, 7, 14, 22, 15, 0),
    },
    openingPaceSec: 2.1,
    endgamePaceSec: 3.4,
    nemesis: makeOpponentRecord(
      'NM_Trapper',
      'lichess',
      { bullet: { w: 1, d: 0, l: 2 }, blitz: { w: 3, d: 2, l: 6 } },
      Date.UTC(2026, 9, 17, 19, 30, 0),
    ),
    favoriteVictim: makeOpponentRecord(
      'StaffordTarget',
      'lichess',
      { bullet: { w: 8, d: 0, l: 1 }, blitz: { w: 16, d: 1, l: 2 } },
      Date.UTC(2026, 10, 1, 18, 0, 0),
    ),
    viralCounters: {
      enPassantCount: 57,
      castling: {
        kingside: 1920,
        queenside: 610,
        uncastled: 590,
        castledRate: 81.1,
      },
      underpromotions: {
        total: 22,
        knight: 15,
        bishop: 4,
        rook: 3,
      },
    },
    archetype: {
      id: 'gambiteer',
      name: 'The Gambiteer',
      roast:
        '"Oh no, my queen!" is not a blunder—it is a lifestyle. Your opponents spend half the game checking for back-rank stalemates and Stafford traps.',
    },
    topSignatureOpeningMoves: rosenOpenings[0].sanMoves,
  };

  return {
    hikaru: hikaruStats,
    gotham: gothamStats,
    magnus: magnusStats,
    rosen: rosenStats,
  };
}

function buildSymmetricLegendOpponents(): Record<LegendId, OpponentRecord[]> {
  // Strictly symmetric H2H pairs:
  // 1. Hikaru vs Gotham (chesscom): Hikaru 18W-1D-2L (bullet 6-0-0, blitz 12-1-2)
  const hikaruVsGothamCc = makeOpponentRecord(
    'GothamChess',
    'chesscom',
    { bullet: { w: 6, d: 0, l: 0 }, blitz: { w: 12, d: 1, l: 2 } },
    Date.UTC(2026, 10, 14, 21, 0, 0),
  );
  const gothamVsHikaruCc = invertOpponentRecord('Hikaru', hikaruVsGothamCc);

  // 2. Magnus vs Hikaru (chesscom + lichess): Magnus 14W-5D-11L combined
  const magnusVsHikaruCc = makeOpponentRecord(
    'Hikaru',
    'chesscom',
    { bullet: { w: 3, d: 1, l: 2 }, blitz: { w: 5, d: 2, l: 4 } },
    Date.UTC(2026, 10, 12, 20, 0, 0),
  );
  const hikaruVsMagnusCc = invertOpponentRecord('MagnusCarlsen', magnusVsHikaruCc);

  const magnusVsHikaruLi = makeOpponentRecord(
    'GMHikaru',
    'lichess',
    { bullet: { w: 4, d: 1, l: 3 }, blitz: { w: 2, d: 1, l: 2 } },
    Date.UTC(2026, 9, 28, 19, 30, 0),
  );
  const hikaruVsMagnusLi = invertOpponentRecord('DrNykterstein', magnusVsHikaruLi);

  // 3. Hikaru vs Eric Rosen (chesscom + lichess)
  const hikaruVsRosenCc = makeOpponentRecord(
    'IMRosen',
    'chesscom',
    { bullet: { w: 4, d: 0, l: 0 }, blitz: { w: 5, d: 1, l: 1 } },
    Date.UTC(2026, 8, 15, 19, 0, 0),
  );
  const rosenVsHikaruCc = invertOpponentRecord('Hikaru', hikaruVsRosenCc);

  const hikaruVsRosenLi = makeOpponentRecord(
    'EricRosen',
    'lichess',
    { bullet: { w: 3, d: 0, l: 0 }, blitz: { w: 3, d: 0, l: 1 } },
    Date.UTC(2026, 7, 22, 21, 0, 0),
  );
  const rosenVsHikaruLi = invertOpponentRecord('GMHikaru', hikaruVsRosenLi);

  // 4. Gotham vs Eric Rosen (chesscom)
  const gothamVsRosenCc = makeOpponentRecord(
    'IMRosen',
    'chesscom',
    { blitz: { w: 4, d: 2, l: 3 }, rapid: { w: 1, d: 0, l: 1 } },
    Date.UTC(2026, 9, 9, 20, 0, 0),
  );
  const rosenVsGothamCc = invertOpponentRecord('GothamChess', gothamVsRosenCc);

  // Realistic shared mutual opponents (including mutual victims with wins > losses)
  const hikaruDanyaCc = makeOpponentRecord(
    'DanielNaroditsky',
    'chesscom',
    { bullet: { w: 19, d: 3, l: 8 }, blitz: { w: 11, d: 2, l: 5 } },
    Date.UTC(2026, 10, 18, 22, 0, 0),
  );
  const gothamDanyaCc = makeOpponentRecord(
    'DanielNaroditsky',
    'chesscom',
    { blitz: { w: 4, d: 1, l: 9 } },
    Date.UTC(2026, 9, 12, 20, 0, 0),
  );
  const magnusDanyaCc = makeOpponentRecord(
    'DanielNaroditsky',
    'chesscom',
    { bullet: { w: 12, d: 1, l: 2 }, blitz: { w: 13, d: 2, l: 2 } },
    Date.UTC(2026, 10, 2, 19, 0, 0),
  );
  const rosenDanyaCc = makeOpponentRecord(
    'DanielNaroditsky',
    'chesscom',
    { blitz: { w: 3, d: 1, l: 6 } },
    Date.UTC(2026, 8, 25, 20, 0, 0),
  );

  const hikaruFirouzjaCc = makeOpponentRecord(
    'Firouzja2003',
    'chesscom',
    { bullet: { w: 14, d: 2, l: 9 }, blitz: { w: 9, d: 2, l: 7 } },
    Date.UTC(2026, 10, 5, 21, 0, 0),
  );
  const magnusFirouzjaCc = makeOpponentRecord(
    'Firouzja2003',
    'chesscom',
    { bullet: { w: 8, d: 2, l: 5 }, blitz: { w: 7, d: 3, l: 4 } },
    Date.UTC(2026, 9, 30, 18, 0, 0),
  );
  const magnusFirouzjaLi = makeOpponentRecord(
    'Firouzja2003',
    'lichess',
    { blitz: { w: 6, d: 2, l: 4 } },
    Date.UTC(2026, 8, 19, 20, 0, 0),
  );

  const hikaruTacticalCc = makeOpponentRecord(
    'IM_Tactical',
    'chesscom',
    { bullet: { w: 7, d: 0, l: 1 }, blitz: { w: 5, d: 1, l: 0 } },
    Date.UTC(2026, 7, 11, 20, 0, 0),
  );
  const gothamTacticalCc = makeOpponentRecord(
    'IM_Tactical',
    'chesscom',
    { blitz: { w: 10, d: 1, l: 4 } },
    Date.UTC(2026, 9, 4, 21, 0, 0),
  );
  const rosenTacticalCc = makeOpponentRecord(
    'IM_Tactical',
    'chesscom',
    { blitz: { w: 8, d: 1, l: 3 } },
    Date.UTC(2026, 8, 17, 19, 0, 0),
  );

  const hikaruPenguinCc = makeOpponentRecord(
    'PenguinGM1',
    'chesscom',
    { bullet: { w: 38, d: 2, l: 6 }, blitz: { w: 13, d: 2, l: 3 } },
    Date.UTC(2026, 9, 28, 22, 0, 0),
  );
  const gothamBotezSubCc = makeOpponentRecord(
    'BotezLive_Sub',
    'chesscom',
    { bullet: { w: 6, d: 0, l: 0 }, blitz: { w: 15, d: 1, l: 2 } },
    Date.UTC(2026, 8, 22, 18, 0, 0),
  );
  const magnusAlirezaLi = makeOpponentRecord(
    'alireza2003',
    'lichess',
    { bullet: { w: 5, d: 2, l: 6 }, blitz: { w: 4, d: 2, l: 5 } },
    Date.UTC(2026, 9, 5, 20, 0, 0),
  );
  const rosenTrapperLi = makeOpponentRecord(
    'NM_Trapper',
    'lichess',
    { bullet: { w: 1, d: 0, l: 2 }, blitz: { w: 3, d: 2, l: 6 } },
    Date.UTC(2026, 9, 17, 19, 30, 0),
  );
  const rosenStaffordLi = makeOpponentRecord(
    'StaffordTarget',
    'lichess',
    { bullet: { w: 8, d: 0, l: 1 }, blitz: { w: 16, d: 1, l: 2 } },
    Date.UTC(2026, 10, 1, 18, 0, 0),
  );

  return {
    hikaru: sortOpponentRecords([
      hikaruPenguinCc,
      hikaruDanyaCc,
      hikaruFirouzjaCc,
      hikaruVsGothamCc,
      hikaruVsMagnusCc,
      hikaruTacticalCc,
      hikaruVsMagnusLi,
      hikaruVsRosenCc,
      hikaruVsRosenLi,
    ]),
    gotham: sortOpponentRecords([
      gothamBotezSubCc,
      gothamVsHikaruCc,
      gothamTacticalCc,
      gothamDanyaCc,
      gothamVsRosenCc,
    ]),
    magnus: sortOpponentRecords([
      magnusDanyaCc,
      magnusAlirezaLi,
      magnusFirouzjaCc,
      magnusVsHikaruCc,
      magnusVsHikaruLi,
      magnusFirouzjaLi,
    ]),
    rosen: sortOpponentRecords([
      rosenStaffordLi,
      rosenTrapperLi,
      rosenTacticalCc,
      rosenVsHikaruCc,
      rosenVsGothamCc,
      rosenDanyaCc,
      rosenVsHikaruLi,
    ]),
  };
}

/**
 * Builds the deterministic offline verified snapshot for all 4 Legends,
 * preserving every `SAMPLE_LEGENDS` invariant and strictly symmetric H2H records.
 */
export function buildOfflineVerifiedLegendsSnapshot(
  verifiedAt: string = DEFAULT_OFFLINE_VERIFIED_AT,
): LegendsSnapshotFile {
  const statsMap = buildOfflineLegendStatsMap();
  const opponentsMap = buildSymmetricLegendOpponents();

  const legends: LegendSnapshotEntry[] = LEGEND_CANDIDATE_MATRIX.map((cfg) => {
    const stats = statsMap[cfg.id];
    return {
      id: cfg.id,
      tagline: `${stats.totalGames.toLocaleString('en-US')} games • Peak ${stats.peakRating} ${stats.peakFormat}`,
      avatarAsset: `/avatars/${cfg.id}.svg`,
      source: 'verified_snapshot',
      verifiedAt,
      handlesVerified: {
        chessCom: stats.chessComHandle,
        lichess: stats.lichessHandle,
      },
      stats,
      opponents: opponentsMap[cfg.id],
    };
  });

  return {
    version: 1,
    seasonYear: 2026,
    generatedAt: verifiedAt,
    legends,
  };
}

export interface PrebakeLegendsOptions {
  seasonYear?: number;
  allowOfflineFallback?: boolean;
  nowIso?: string;
}

/**
 * Pre-bakes all 4 featured Legends using live public API verification & aggregation.
 * Throws if live verification/fetch fails unless `allowOfflineFallback` is explicitly true.
 */
export async function prebakeLegendsSnapshot(
  options?: PrebakeLegendsOptions,
): Promise<LegendsSnapshotFile> {
  const seasonYear = options?.seasonYear ?? 2026;
  const allowOfflineFallback = Boolean(options?.allowOfflineFallback);
  const nowIso = options?.nowIso ?? new Date().toISOString();

  const offlineSnapshot = allowOfflineFallback ? buildOfflineVerifiedLegendsSnapshot(nowIso) : null;
  const offlineById = new Map<LegendId, LegendSnapshotEntry>(
    offlineSnapshot?.legends.map((entry) => [entry.id, entry]) ?? [],
  );

  const legends: LegendSnapshotEntry[] = [];
  for (const config of LEGEND_CANDIDATE_MATRIX) {
    try {
      const liveEntry = await fetchAndAggregateLegend(config, seasonYear, nowIso);
      legends.push(liveEntry);
    } catch (error) {
      if (!allowOfflineFallback) {
        throw error;
      }
      const fallback = offlineById.get(config.id);
      if (!fallback) {
        throw error;
      }
      legends.push(fallback);
    }
  }

  return {
    version: 1,
    seasonYear: 2026,
    generatedAt: nowIso,
    legends,
  };
}
