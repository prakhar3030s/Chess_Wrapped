import type {
  ArchetypeId,
  BentoCopyConfig,
  ChessWrappedStats,
  CopyMode,
  SpotlightMetricId,
  SpotlightTileData,
  ThemeTokens,
} from '../types';

export interface SpotlightOption {
  id: SpotlightMetricId;
  label: string;
}

export const SPOTLIGHT_OPTIONS: readonly SpotlightOption[] = [
  { id: 'flags_upset', label: 'Flags / Upset' },
  { id: 'nemesis', label: 'Nemesis' },
  { id: 'color_split', label: 'White/Black Split' },
  { id: 'en_passant_clock', label: 'En Passant & Clock' },
];

export const CLEAN_ARCHETYPE_TITLES: Record<ArchetypeId, string> = {
  bullet_addict: 'Midnight Speed Specialist',
  tilt_spiral: 'High-Volume Competitor',
  flag_hunter: 'Time-Scramble Tactician',
  endgame_grinder: 'Endgame Specialist',
  gambiteer: 'Dynamic Tactician',
  system_robot: 'Repertoire Specialist',
  giant_killer: 'Giant Killer',
  weekend_warrior: 'Balanced Strategist',
};

export function getBannerLabelColor(theme: ThemeTokens): string {
  return theme.id === 'editorial' ? '#D4CFC4' : theme.muted;
}

export function getBentoCopyConfig(stats: ChessWrappedStats, mode: CopyMode): BentoCopyConfig {
  if (mode === 'clean') {
    const winTileFooter =
      stats.bestHeater && stats.bestHeater.wins >= 2
        ? `BEST STREAK: ${stats.bestHeater.wins} WINS`
        : `${stats.wins}W • ${stats.draws}D • ${stats.losses}L`;

    const storyVerdict =
      stats.peakRating > 0
        ? `${stats.totalGames.toLocaleString()} games at ${stats.winRate}% win rate • Peak ${stats.peakRating.toLocaleString()} ${stats.peakFormat}.`
        : `${stats.totalGames.toLocaleString()} games played in ${stats.year} at ${stats.winRate}% win rate.`;

    return {
      mode: 'clean',
      winTileLabel: 'WIN RATE',
      winTileFooter,
      bannerLabel: 'PLAYER PROFILE',
      archetypeTitle: CLEAN_ARCHETYPE_TITLES[stats.archetype.id],
      storyVerdict,
    };
  }

  const winTileFooter =
    stats.worstTilt.losses >= 2
      ? `WORST TILT: ${stats.worstTilt.losses}L IN ${stats.worstTilt.minutes}M`
      : 'TILT: 0 SPIRALS';

  return {
    mode: 'roast',
    winTileLabel: 'WIN / TILT RATE',
    winTileFooter,
    bannerLabel: 'CHESS CLASS',
    archetypeTitle: stats.archetype.name,
    storyVerdict: stats.archetype.roast,
  };
}

export function getSpotlightTileData(
  stats: ChessWrappedStats,
  spotlight: SpotlightMetricId,
  mode: CopyMode,
): SpotlightTileData {
  switch (spotlight) {
    case 'nemesis':
      return {
        id: 'nemesis',
        label: mode === 'roast' ? `${stats.year} NEMESIS` : 'TOUGHEST FOE',
        value: stats.nemesis ? `${stats.nemesis.wins}\u2013${stats.nemesis.losses}` : 'NONE',
        sublabel: stats.nemesis ? `@${stats.nemesis.oppName}` : 'MIN 3 GAMES REQ',
      };

    case 'color_split':
      return {
        id: 'color_split',
        label: 'W / B WIN %',
        value: `${Math.round(stats.whiteStats.winRate)}/${Math.round(stats.blackStats.winRate)}%`,
        sublabel: `W ${stats.whiteStats.games.toLocaleString()} • B ${stats.blackStats.games.toLocaleString()}`,
      };

    case 'en_passant_clock':
      return {
        id: 'en_passant_clock',
        label: 'EN PASSANT',
        value: stats.viralCounters.enPassantCount.toLocaleString(),
        sublabel: stats.closestFlagEscape
          ? `ESCAPE ${stats.closestFlagEscape.formattedClock}`
          : `CASTLE ${stats.viralCounters.castling.castledRate}%`,
      };

    case 'flags_upset':
    default:
      return {
        id: 'flags_upset',
        label: mode === 'roast' ? 'FLAGS / UPSET' : 'TIME WINS / UPSET',
        value: stats.flagWins.toLocaleString(),
        sublabel:
          stats.giantKiller && stats.giantKiller.diff > 0
            ? `BEAT ${stats.giantKiller.oppRating}`
            : `${stats.flagPct}% OF WINS`,
      };
  }
}

export function formatHandlesText(stats: ChessWrappedStats): string {
  const parts: string[] = [];
  const cc = stats.chessComHandle.trim().replace(/^@+/, '');
  const li = stats.lichessHandle.trim().replace(/^@+/, '');
  if (cc) parts.push(`@${cc}`);
  if (li) parts.push(`@${li}`);
  if (parts.length > 0) {
    return parts.join(' • ');
  }
  const fallback = stats.displayName.trim().replace(/^@+/, '') || 'Player';
  return `@${fallback}`;
}

export function formatPlatformSplitText(stats: ChessWrappedStats): string {
  const parts: string[] = [];
  if (stats.chessComGames > 0) {
    parts.push(`${stats.chessComGames.toLocaleString()} Chess.com`);
  }
  if (stats.lichessGames > 0) {
    parts.push(`${stats.lichessGames.toLocaleString()} Lichess`);
  }
  if (parts.length === 0) {
    return '0 Games';
  }
  return parts.join(' • ');
}

export function formatCompactMoves(moves: number): string {
  const safe = Number.isFinite(moves) ? Math.max(0, Math.round(moves)) : 0;
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(1)}K`;
  }
  return `${safe}`;
}

export function formatPeakBadgeText(stats: ChessWrappedStats): string {
  return stats.peakRating > 0
    ? `PEAK ${stats.peakRating.toLocaleString()} ${stats.peakFormat.toUpperCase()}`
    : 'UNRATED';
}

export function formatEloDeltaPill(stats: ChessWrappedStats): string {
  if (stats.peakRating <= 0) {
    return '0 ELO';
  }
  return `${stats.eloDelta >= 0 ? '+' : ''}${stats.eloDelta} ELO`;
}

export function truncateDomText(text: string, maxChars: number): string {
  if (maxChars <= 0) return '';
  const str = String(text);
  if (str.length <= maxChars) return str;
  if (maxChars === 1) return '…';
  return `${str.slice(0, maxChars - 1).trimEnd()}…`;
}
