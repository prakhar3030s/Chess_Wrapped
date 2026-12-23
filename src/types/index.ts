export type Platform = 'chesscom' | 'lichess';
export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily';
export type TimeClassLabel = 'Bullet' | 'Blitz' | 'Rapid' | 'Daily';
export type PlatformSpeedKey = `${Platform}:${TimeClass}`;
export type GameOutcome = 'win' | 'draw' | 'loss';
export type PlayerColor = 'white' | 'black';
export type SeasonYear = number;

export type ThemeId =
  | 'neon'
  | 'editorial'
  | 'felt'
  | 'midnight'
  | 'pop-bento'
  | 'terminal-emerald'
  | 'hot-poster'
  | 'cobalt-lime'
  | 'carbon-glass'
  | 'emerald-poster';

export type BentoLayoutArchetype =
  'brutalist-bento' | 'pop-bento' | 'hero-grid' | 'editorial-poster' | 'carbon-glass';

export interface ThemeTokens {
  id: ThemeId;
  name: string;
  layoutArchetype?: BentoLayoutArchetype;
  avatarShape?: 'rounded-square' | 'circle';
  canvasGrid?: boolean;
  radialGlowColor?: string;
  statusDotColor?: string;
  dividerColor?: string;
  pillBadgeBg?: string;
  pillBadgeText?: string;
  accentTileBg?: string;
  accentTileText?: string;
  bg: string;
  surface: string;
  border: string;
  outerBorder: string;
  text: string;
  muted: string;
  limeBg: string;
  limeText: string;
  redBg: string;
  redText: string;
  lavBg: string;
  lavText: string;
  amberBg: string;
  amberText: string;
  cobaltBg: string;
  cobaltText: string;
  bannerBg: string;
  bannerText: string;
  bannerLabelColor?: string;
  dividerAlpha?: number;
  qrBgColor?: string;
  qrFgColor?: string;
  dnaColors: [string, string, string, string, string];
  heat: [string, string, string, string, string];
}

export interface ContrastPairResult {
  pairName: string;
  fg: string;
  bg: string;
  ratio: number;
  requiredRatio: number;
  passes: boolean;
}

export interface ThemeContrastReport {
  themeId: ThemeId;
  passesAll: boolean;
  pairs: ContrastPairResult[];
}

export interface PlayerProfile {
  platform: Platform;
  username: string;
  displayName: string;
  avatarUrl?: string;
  title?: string;
  url: string;
}

export type ApiErrorCode = 'NOT_FOUND' | 'RATE_LIMITED' | 'ABORTED' | 'API_ERROR';

export class ApiClientError extends Error {
  public readonly code: ApiErrorCode;
  public readonly status?: number;
  public readonly platform?: Platform;

  constructor(
    code: ApiErrorCode,
    message: string,
    opts?: { status?: number; platform?: Platform },
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = opts?.status;
    this.platform = opts?.platform;
  }
}

export interface GameClockSummary {
  baseSeconds: number | null;
  incrementSeconds: number;
  /** Player's remaining clock (seconds) after player's last recorded move */
  myLastClockSec: number | null;
  /** Opponent's remaining clock (seconds) after opponent's last recorded move — canonical clock checked for Bug Fix #3 flag wins */
  oppLastClockSec: number | null;
  /** Telemetry alias equal to oppLastClockSec when evaluating timeout flag wins (or Math.min when both clocks exist for general inspection; NEVER used alone to trigger isFlagWin) */
  minRemainingClockSec: number | null;
  openingAvgSecPerMove: number | null;
  openingMoveSamples: number;
  endgameAvgSecPerMove: number | null;
  endgameMoveSamples: number;
}

export interface NormalizedGame {
  id: string;
  platform: Platform;
  /** Game end timestamp in epoch ms */
  timestamp: number;
  /** Game start timestamp in epoch ms (falls back to timestamp when unavailable) */
  startTimestamp: number;
  timeClass: TimeClass;
  rated: boolean;
  variant: string;
  myColor: PlayerColor;
  myRating: number;
  oppRating: number;
  oppName: string;
  outcome: GameOutcome;
  termination: string;
  isTimeout: boolean;
  /** True only for bullet/blitz timeout wins where flagging opponent's oppLastClockSec <= 10s */
  isFlagWin: boolean;
  /** Whole move count (White move numbers, Bug Fix #1) */
  moves: number;
  /** Cleaned SAN tokens in ply order (no move numbers, comments, NAGs, or results) */
  sanMoves: string[];
  opening: string;
  rawOpening: string;
  ecoCode?: string;
  url: string;
  clock?: GameClockSummary;
}

export interface FetchOptions {
  includeUnrated?: boolean; // default: true
  includeVariants?: boolean; // default: false
  includeAborted?: boolean; // default: false
  maxGames?: number; // default: 10000
  timeZone?: string; // default: resolved local timezone (used for +/-24h boundary fetches)
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

export interface PlatformFetchResult {
  profile: PlayerProfile;
  games: NormalizedGame[];
  truncated: boolean;
  truncationLimit?: number;
  warnings: string[];
}

export interface RatingPoint {
  timestamp: number;
  rating: number;
  url: string;
}

export interface PlatformSpeedStat {
  key: PlatformSpeedKey;
  platform: Platform;
  timeClass: TimeClass;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  peakRating: number;
  startRating: number | null;
  endRating: number | null;
  eloDelta: number;
  history: RatingPoint[];
}

export interface OpeningStat {
  name: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  pct: number;
  winRate: number;
  /** Representative opening SAN ply sequence (up to 12 plies) from player's games */
  sanMoves?: string[];
}

export interface ColorSplitStat {
  games: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  bestOpening: OpeningStat | null;
}

export interface OpponentRecord {
  oppName: string;
  oppLower: string;
  platform: Platform;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  scorePct: number;
  bySpeed: Record<TimeClass, { w: number; d: number; l: number }>;
  lastTimestamp: number;
}

export interface FlagEscapeRecord {
  clockSec: number;
  formattedClock: string;
  oppName: string;
  oppRating: number;
  timeClass: TimeClass;
  platform: Platform;
  url: string;
  timestamp: number;
}

export interface TimeBankRegretRecord {
  unusedPct: number;
  remainingSec: number;
  baseSeconds: number;
  formattedRemaining: string;
  moves: number;
  oppName: string;
  timeClass: TimeClass;
  platform: Platform;
  url: string;
  timestamp: number;
}

export interface StreakHeaterRecord {
  wins: number;
  startTimestamp: number;
  endTimestamp: number;
  dateStr: string;
  eloGain: number;
}

export interface TiltSpiralRecord {
  losses: number;
  minutes: number;
  dateStr: string;
  eloDrop: number;
  startTimestamp: number;
  endTimestamp: number;
}

export interface ViralCounters {
  enPassantCount: number;
  castling: {
    kingside: number;
    queenside: number;
    uncastled: number;
    castledRate: number;
  };
  underpromotions: {
    total: number;
    knight: number;
    bishop: number;
    rook: number;
  };
}

export type ArchetypeId =
  | 'bullet_addict'
  | 'tilt_spiral'
  | 'flag_hunter'
  | 'endgame_grinder'
  | 'gambiteer'
  | 'system_robot'
  | 'giant_killer'
  | 'weekend_warrior';

export interface ArchetypeResult {
  id: ArchetypeId;
  name: string;
  roast: string;
}

export interface GiantKillerRecord {
  myRating: number;
  oppRating: number;
  diff: number;
  oppName: string;
  platform: Platform;
  timeClass: TimeClass;
  url: string;
}

export interface FastestCollapseRecord {
  moves: number;
  oppName: string;
  platform: Platform;
  timeClass: TimeClass;
  url: string;
  /** Player's color in the collapsed game */
  myColor?: PlayerColor;
  /** Full cleaned SAN ply sequence of the collapsed game */
  sanMoves?: string[];
  /** Termination reason (e.g. 'checkmated', 'resigned', 'mate') */
  termination?: string;
}

export interface ChessWrappedStats {
  isLegend: boolean;
  dataSource?: 'live' | 'demo_snapshot';
  year: SeasonYear;
  timeZone: string;
  displayName: string;
  chessComHandle: string;
  lichessHandle: string;
  avatarUrl?: string;
  monogram: string;
  totalGames: number;
  chessComGames: number;
  lichessGames: number;
  truncated: boolean;
  truncationLimit?: number;
  wins: number;
  draws: number;
  losses: number;
  winRate: number;
  /** Peak rating across all platforms & speeds, tagged with source platform & format */
  peakRating: number;
  peakFormat: TimeClassLabel;
  peakPlatform: Platform;
  peakRatingUrl: string;
  /** Primary (platform, timeClass) used for eloDelta */
  primaryPlatformSpeed: PlatformSpeedKey;
  eloDelta: number;
  platformSpeedStats: Partial<Record<PlatformSpeedKey, PlatformSpeedStat>>;
  totalMoves: number;
  avgMoves: number;
  pawnKm: number;
  /** Rounded integer percentages (0..100) per speed; all 0 when totalGames === 0 */
  timeSplit: Record<TimeClass, number>;
  hoursPlayed: number;
  monthlyCounts: number[]; // length 12
  heatmapStartDow: number; // 0 (Sun) .. 6 (Sat)
  heatmapColumns: number; // 53 for 2025/2026
  heatmapDays: number[]; // 365 or 366 daily counts in local TZ
  heatmapMatrix: (number | null)[]; // length heatmapColumns * 7, column-major
  openings: OpeningStat[]; // top 5
  openingThresholdUsed: 15 | 5 | 3 | 1;
  mostLethal: OpeningStat | null;
  cursedHabit: OpeningStat | null;
  whiteStats: ColorSplitStat;
  blackStats: ColorSplitStat;
  giantKiller: GiantKillerRecord | null;
  fastestCollapse: FastestCollapseRecord | null;
  dayGames: number;
  dayWinRate: number | null;
  midnightGames: number;
  midnightWinRate: number | null;
  midnightStatus: 'ok' | 'no_midnight_games';
  midnightStatusLabel: string;
  weekendPct: number;
  bestHeater: StreakHeaterRecord | null;
  worstTilt: TiltSpiralRecord;
  oneMoreGamePct: number;
  oneMoreGameCount: number;
  flagWins: number;
  flagPct: number;
  closestFlagEscape: FlagEscapeRecord | null;
  biggestTimeBankRegret: TimeBankRegretRecord | null;
  openingPaceSec: number | null;
  endgamePaceSec: number | null;
  nemesis: OpponentRecord | null;
  favoriteVictim: OpponentRecord | null;
  viralCounters: ViralCounters;
  archetype: ArchetypeResult;
  /** Convenience copy of openings[0]?.sanMoves for Slide 4 signature mini-board */
  topSignatureOpeningMoves?: string[];
}

export interface CachedUserSummary {
  version: 1;
  savedAt: number;
  cacheKey: string;
  stats: ChessWrappedStats;
  /** Compact per-opponent records so cached users retain full H2H & mutual victim detection */
  opponents: OpponentRecord[];
}

export interface HeadToHeadSummary {
  p1Wins: number;
  draws: number;
  p2Wins: number;
  totalGames: number;
  bySpeed: Record<TimeClass, { p1Wins: number; draws: number; p2Wins: number }>;
  byPlatform: Record<Platform, { p1Wins: number; draws: number; p2Wins: number }>;
}

export interface MutualOpponentRecord {
  oppName: string;
  oppLower: string;
  platform: Platform;
  p1Record: OpponentRecord;
  p2Record: OpponentRecord;
}

export interface WorkerProgressPayload {
  phase: 'fetching_chesscom' | 'fetching_lichess' | 'parsing' | 'aggregating' | 'complete';
  message: string;
  gamesParsed: number;
  pct: number; // 0..100
}

export interface WorkerProgressMessage {
  type: 'PROGRESS';
  requestId: string;
  progress: WorkerProgressPayload;
}

export interface WorkerWrappedResult {
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
  warnings: string[];
}

export interface WorkerResultMessage {
  type: 'RESULT';
  requestId: string;
  result: WorkerWrappedResult;
}

export interface WorkerErrorMessage {
  type: 'ERROR';
  requestId: string;
  error: {
    code: 'NOT_FOUND' | 'NO_GAMES' | 'RATE_LIMITED' | 'ABORTED' | 'API_ERROR' | 'UNKNOWN';
    message: string;
  };
}

export type WorkerResponseMessage =
  WorkerProgressMessage | WorkerResultMessage | WorkerErrorMessage;

export type WorkerRequestMessage =
  | {
      type: 'RUN_WRAPPED';
      requestId: string;
      payload: {
        chessComUser?: string;
        lichessUser?: string;
        year: SeasonYear;
        timeZone: string;
        options?: FetchOptions;
      };
    }
  | {
      type: 'AGGREGATE_GAMES';
      requestId: string;
      payload: {
        chessComHandle?: string;
        lichessHandle?: string;
        avatarUrl?: string;
        year: SeasonYear;
        timeZone: string;
        games: NormalizedGame[];
        truncated?: boolean;
        truncationLimit?: number;
        warnings?: string[];
      };
    }
  | {
      type: 'CANCEL';
      requestId: string;
    };

export type PreviewRatio = '1:1' | '9:16';

export type CopyMode = 'roast' | 'clean';

export type SpotlightMetricId = 'flags_upset' | 'nemesis' | 'color_split' | 'en_passant_clock';

export interface SpotlightTileData {
  id: SpotlightMetricId;
  label: string;
  value: string;
  sublabel: string;
}

export interface BentoCopyConfig {
  mode: CopyMode;
  winTileLabel: string;
  winTileFooter: string;
  bannerLabel: string;
  archetypeTitle: string;
  storyVerdict: string;
}

export interface ExportPngOptions {
  stats: ChessWrappedStats;
  themeId: ThemeId;
  ratio: PreviewRatio;
  copyMode: CopyMode;
  spotlight: SpotlightMetricId;
  shareUrl: string;
  fontTimeoutMs?: number;
}

export interface ExportPngResult {
  blob: Blob;
  filename: string;
  width: 1080;
  height: 1080 | 1920;
  fontsReady: boolean;
  fontsTimedOut: boolean;
}

export type LegendId = 'hikaru' | 'gotham' | 'magnus' | 'rosen';
export type LegendDataSource = 'sample' | 'live';

export interface LegendCandidateConfig {
  id: LegendId;
  displayName: string;
  monogram: string;
  timeZone: string;
  chessComCandidates: readonly string[];
  lichessCandidates: readonly string[];
  accentColor: string;
  taglineHint?: string;
}

export interface LegendSnapshotEntry {
  id: LegendId;
  tagline: string;
  avatarAsset: string;
  source: 'live' | 'demo_snapshot';
  verifiedAt: string;
  handlesVerified: {
    chessCom: string;
    lichess: string;
  };
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
}

export interface LegendsSnapshotFile {
  version: 1;
  seasonYear: SeasonYear;
  generatedAt: string;
  legends: LegendSnapshotEntry[];
}

export interface RivalryPlayerInput {
  chessComHandle: string;
  lichessHandle: string;
}

export interface RivalryPlayerData {
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
  source: 'live' | 'cache' | 'legend';
}

export interface CompatibilityBreakdown {
  timeControlOverlap: number;
  moveLengthScore: number;
  openingOverlap: number;
  lateNightScore: number;
}

export interface CompatibilityScoreResult {
  score: number;
  chaosScore: number;
  label: string;
  summary: string;
  breakdown: CompatibilityBreakdown;
  sharedOpenings: string[];
}

export interface RivalryComparisonResult {
  year: SeasonYear;
  p1: ChessWrappedStats;
  p2: ChessWrappedStats;
  h2h: HeadToHeadSummary;
  hasSharedPlatform: boolean;
  compatibility: CompatibilityScoreResult;
  mutualOpponents: MutualOpponentRecord[];
  mutualVictims: MutualOpponentRecord[];
  eloLeader: 'p1' | 'p2' | 'tie';
  eloDiff: number;
  volumeLeader: 'p1' | 'p2' | 'tie';
  tiltLoser: 'p1' | 'p2' | 'tie' | 'none';
  flagKing: 'p1' | 'p2' | 'tie';
  verdict: string;
}

export interface ExportRivalryPosterOptions {
  comparison: RivalryComparisonResult;
  themeId: ThemeId;
  ratio: PreviewRatio;
  shareUrl: string;
  fontTimeoutMs?: number;
}
