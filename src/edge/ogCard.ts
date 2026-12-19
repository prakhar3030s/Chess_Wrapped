import { THEMES } from '../themes/tokens.js';
import type { ChessWrappedStats, ThemeId } from '../types/index.js';
import {
  formatCompactMoves,
  formatEloDeltaPill,
  formatHandlesText,
  formatPeakBadgeText,
  getBannerLabelColor,
} from '../utils/bentoCopy.js';

export function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clampLabel(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function renderOgCardSvg(params: {
  stats?: ChessWrappedStats | null;
  themeId?: ThemeId;
  year?: number;
}): string {
  const themeId: ThemeId = params.themeId && params.themeId in THEMES ? params.themeId : 'neon';
  const theme = THEMES[themeId];
  const stats = params.stats ?? null;
  const year = stats?.year ?? params.year ?? 2026;
  const bannerLabelColor = getBannerLabelColor(theme);

  if (!stats) {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Chess Wrapped ${year}">`,
      `<rect width="1200" height="630" fill="${theme.bg}" />`,
      `<rect x="28" y="28" width="1144" height="574" fill="${theme.surface}" stroke="${theme.outerBorder}" stroke-width="6" />`,
      `<rect x="64" y="68" width="260" height="44" fill="${theme.limeBg}" stroke="${theme.border}" stroke-width="2" />`,
      `<text x="82" y="97" fill="${theme.limeText}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="2">CHESS WRAPPED // ${year}</text>`,
      `<text x="64" y="255" fill="${theme.text}" font-family="Syne, sans-serif" font-size="96" font-weight="800">YOUR ${year} IN</text>`,
      `<text x="64" y="362" fill="${theme.bannerText}" font-family="Syne, sans-serif" font-size="96" font-weight="800">64 SQUARES.</text>`,
      `<text x="64" y="452" fill="${theme.muted}" font-family="Space Grotesk, sans-serif" font-size="28" font-weight="500">Chess.com + Lichess unified • Zero login • 2 AM tilt forensics</text>`,
      `<text x="64" y="544" fill="${theme.text}" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" letter-spacing="2">CHESSWRAPPED.COM</text>`,
      `</svg>`,
    ].join('\n');
  }

  const handles = escapeXml(clampLabel(formatHandlesText(stats), 42));
  const displayName = escapeXml(clampLabel(stats.displayName.toUpperCase(), 24));
  const peakBadge = escapeXml(clampLabel(formatPeakBadgeText(stats), 24));
  const eloDelta = escapeXml(formatEloDeltaPill(stats));
  const archetypeName = escapeXml(clampLabel(stats.archetype.name, 30));
  const topOpening = escapeXml(clampLabel(stats.openings[0]?.name ?? 'Unclassified', 26));
  const movesCompact = escapeXml(formatCompactMoves(stats.totalMoves));
  const monogram = escapeXml(clampLabel(stats.monogram || 'CW', 3));
  const tiltSummary = escapeXml(
    stats.worstTilt.losses >= 2
      ? `WORST TILT: ${stats.worstTilt.losses}L IN ${stats.worstTilt.minutes}M`
      : 'TILT: 0 SPIRALS',
  );

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${displayName} Chess Wrapped ${year}">`,
    `<rect width="1200" height="630" fill="${theme.bg}" />`,
    `<rect x="28" y="28" width="1144" height="574" fill="${theme.bg}" stroke="${theme.outerBorder}" stroke-width="6" />`,
    // Header
    `<rect x="64" y="64" width="76" height="76" fill="${theme.limeBg}" stroke="${theme.outerBorder}" stroke-width="3" />`,
    `<text x="102" y="112" text-anchor="middle" fill="${theme.limeText}" font-family="Syne, sans-serif" font-size="30" font-weight="800">${monogram}</text>`,
    `<text x="162" y="98" fill="${theme.text}" font-family="Syne, sans-serif" font-size="38" font-weight="800">${displayName}</text>`,
    `<text x="162" y="132" fill="${theme.muted}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="500">${handles}</text>`,
    `<rect x="850" y="76" width="286" height="48" fill="${theme.surface}" stroke="${theme.border}" stroke-width="2" />`,
    `<text x="993" y="108" text-anchor="middle" fill="${theme.text}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700">${peakBadge}</text>`,
    // Top Row Stat Blocks
    `<rect x="64" y="172" width="340" height="176" fill="${theme.limeBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="90" y="208" fill="${theme.limeText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700" letter-spacing="1.5">GAMES PLAYED</text>`,
    `<text x="90" y="286" fill="${theme.limeText}" font-family="Syne, sans-serif" font-size="72" font-weight="800">${escapeXml(stats.totalGames.toLocaleString('en-US'))}</text>`,
    `<text x="90" y="324" fill="${theme.limeText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${escapeXml(`${movesCompact} MOVES • ${stats.pawnKm} KM`)}</text>`,

    `<rect x="430" y="172" width="340" height="176" fill="${theme.redBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="456" y="208" fill="${theme.redText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700" letter-spacing="1.5">WIN / TILT RATE</text>`,
    `<text x="456" y="286" fill="${theme.redText}" font-family="Syne, sans-serif" font-size="72" font-weight="800">${escapeXml(`${stats.winRate}%`)}</text>`,
    `<text x="456" y="324" fill="${theme.redText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${tiltSummary}</text>`,

    `<rect x="796" y="172" width="340" height="176" fill="${theme.cobaltBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="822" y="208" fill="${theme.cobaltText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700" letter-spacing="1.5">RATING DELTA / #1</text>`,
    `<text x="822" y="280" fill="${theme.cobaltText}" font-family="Syne, sans-serif" font-size="56" font-weight="800">${eloDelta}</text>`,
    `<text x="822" y="324" fill="${theme.cobaltText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${topOpening}</text>`,

    // Editorial Banner
    `<rect x="64" y="378" width="1072" height="122" fill="${theme.bannerBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="96" y="447" fill="${bannerLabelColor}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="3">CHESS CLASS // ${year}</text>`,
    `<text x="1104" y="458" text-anchor="end" fill="${theme.bannerText}" font-family="Instrument Serif, Georgia, serif" font-style="italic" font-size="68">${archetypeName}</text>`,

    // Footer
    `<text x="64" y="556" fill="${theme.muted}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="2">CHESSWRAPPED.COM // ${year}</text>`,
    `<text x="1136" y="556" text-anchor="end" fill="${theme.muted}" font-family="JetBrains Mono, monospace" font-size="18" font-weight="500">${escapeXml(stats.timeZone)}</text>`,
    `</svg>`,
  ].join('\n');
}
