import { useState } from 'react';
import { SITE_DISPLAY_HOST } from '../config/site.js';
import {
  CarbonGlassCard,
  EditorialPosterCard,
  HeroGridCard,
  PopBentoCard,
} from './BentoCardLayouts.js';
import { FitText } from './FitText.js';
import { THEMES } from '../themes/tokens.js';
import type { ChessWrappedStats, CopyMode, SpotlightMetricId, ThemeId } from '../types/index.js';
import {
  formatCompactMoves,
  formatEloDeltaPill,
  formatHandlesText,
  formatPeakBadgeText,
  formatPlatformSplitText,
  getBannerLabelColor,
  getBentoCopyConfig,
  getSpotlightTileData,
} from '../utils/bentoCopy.js';

export interface BentoCardProps {
  stats: ChessWrappedStats;
  themeId: ThemeId;
  copyMode: CopyMode;
  spotlight: SpotlightMetricId;
  showShadow?: boolean;
  testId?: string;
}

function isDemoStats(stats: Pick<ChessWrappedStats, 'isLegend' | 'dataSource'>): boolean {
  return Boolean(stats.isLegend && stats.dataSource !== 'live');
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(255, 255, 255, ${alpha})`;
}

export function BentoCard({
  stats,
  themeId,
  copyMode,
  spotlight,
  showShadow = true,
  testId,
}: BentoCardProps) {
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);
  const imgError = Boolean(stats.avatarUrl && failedAvatarUrl === stats.avatarUrl);

  const theme = THEMES[themeId];
  const isDemo = isDemoStats(stats);
  const copy = getBentoCopyConfig(stats, copyMode);
  const spotlightData = getSpotlightTileData(stats, spotlight, copyMode);
  const bannerLabelColor = theme.bannerLabelColor ?? getBannerLabelColor(theme);

  const handlesText = formatHandlesText(stats);
  const platformSplitText = formatPlatformSplitText(stats);
  const peakBadgeText = formatPeakBadgeText(stats);
  const eloDeltaPill = formatEloDeltaPill(stats);

  const months = Array.from({ length: 12 }, (_, idx) => stats.monthlyCounts[idx] ?? 0);
  const maxMonth = Math.max(1, ...months);

  const totalOpeningPct = stats.openings.reduce((acc, op) => acc + Math.max(0, op.pct), 0);

  const cols = Math.max(0, Math.floor(stats.heatmapColumns));
  const totalMatrixCells = cols * 7;
  const hasMatrix = cols > 0 && stats.heatmapMatrix.length > 0;
  const maxHeat = Math.max(
    1,
    ...stats.heatmapMatrix.filter((v): v is number => typeof v === 'number' && v > 0),
  );

  const showAvatarImg = Boolean(stats.avatarUrl && stats.avatarUrl.trim() && !imgError);

  if (theme.layoutArchetype && theme.layoutArchetype !== 'brutalist-bento') {
    const layoutProps = {
      stats,
      theme,
      copy,
      spotlightData,
      showAvatarImg,
      onAvatarError: () => setFailedAvatarUrl(stats.avatarUrl ?? null),
      showShadow,
      testId,
    };
    switch (theme.layoutArchetype) {
      case 'pop-bento':
        return <PopBentoCard {...layoutProps} />;
      case 'hero-grid':
        return <HeroGridCard {...layoutProps} />;
      case 'editorial-poster':
        return <EditorialPosterCard {...layoutProps} />;
      case 'carbon-glass':
        return <CarbonGlassCard {...layoutProps} />;
    }
  }

  return (
    <div
      data-testid={testId ?? 'bento-summary-card'}
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
        borderColor: theme.outerBorder,
        boxShadow: showShadow ? `6px 6px 0 ${theme.outerBorder}` : 'none',
      }}
      className="w-full rounded-sm p-4 sm:p-5 border-2 transition-colors duration-200"
    >
      {/* Slot 1: Header */}
      <div
        style={{ borderColor: theme.border }}
        className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b-2"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            style={{
              backgroundColor: theme.limeBg,
              color: theme.limeText,
              borderColor: theme.outerBorder,
            }}
            className="w-10 h-10 shrink-0 rounded-sm flex items-center justify-center font-display font-extrabold text-base border-2 overflow-hidden"
          >
            {showAvatarImg ? (
              <img
                src={stats.avatarUrl}
                alt={stats.displayName}
                onError={() => setFailedAvatarUrl(stats.avatarUrl ?? null)}
                className="w-full h-full object-cover"
              />
            ) : (
              <span>{stats.monogram}</span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-display font-extrabold text-base sm:text-lg leading-none uppercase">
                MY {stats.year}
              </span>
              {isDemo && (
                <span
                  data-testid="bento-demo-badge"
                  style={{
                    backgroundColor: theme.amberBg,
                    color: theme.amberText,
                    borderColor: theme.border,
                  }}
                  className="px-1.5 py-0.5 rounded-sm font-mono text-[9px] font-bold uppercase tracking-wider border whitespace-nowrap"
                >
                  DEMO SNAPSHOT
                </span>
              )}
            </div>
            <div
              style={{ color: theme.muted }}
              className="font-mono text-[11px] mt-0.5 min-w-0 truncate"
              title={handlesText}
            >
              {handlesText}
            </div>
          </div>
        </div>

        <div
          style={{
            backgroundColor: theme.surface,
            borderColor: theme.border,
            color: theme.text,
          }}
          className="shrink-0 max-w-full px-2.5 py-1 rounded-sm font-mono text-[10px] sm:text-[11px] font-bold uppercase border whitespace-nowrap"
        >
          {peakBadgeText}
        </div>
      </div>

      {/* Top Row: Slot 2 & Slot 3 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
        {/* Slot 2: Top-Left Large (GAMES PLAYED) */}
        <div
          style={{
            backgroundColor: theme.limeBg,
            color: theme.limeText,
            borderColor: theme.border,
          }}
          className="cq-tile p-3.5 rounded-sm border-2 flex flex-col justify-between min-w-0 overflow-hidden"
        >
          <div className="min-w-0 space-y-1">
            <div className="font-mono text-[10px] font-bold uppercase tracking-widest opacity-80">
              GAMES PLAYED
            </div>
            <FitText
              className="font-display font-extrabold cq-stat-lg leading-none"
              minFontSizePx={16}
              maxFontSizePx={48}
            >
              {stats.totalGames.toLocaleString('en-US')}
            </FitText>
            <FitText
              className="font-mono text-[10px] font-bold opacity-80"
              minFontSizePx={8}
              maxFontSizePx={11}
              title={platformSplitText}
            >
              {platformSplitText}
            </FitText>
          </div>

          <div
            data-testid="bento-monthly-chart"
            className="flex items-end gap-1 h-10 mt-3 pt-1"
            aria-label="Monthly games bar chart"
          >
            {months.map((count, idx) => {
              const heightValue =
                count > 0 ? `${Math.max(12, Math.round((count / maxMonth) * 100))}%` : '4px';
              const opacityValue = count > 0 ? 0.35 + (count / maxMonth) * 0.65 : 0.25;
              return (
                <div
                  key={idx}
                  data-testid={`bento-month-bar-${idx}`}
                  title={`Month ${idx + 1}: ${count.toLocaleString('en-US')} games`}
                  style={{
                    height: heightValue,
                    backgroundColor: theme.limeText,
                    opacity: opacityValue,
                  }}
                  className="flex-1 rounded-t-[1px]"
                />
              );
            })}
          </div>
        </div>

        {/* Slot 3: Top-Right Large (WIN / TILT RATE) */}
        <div
          style={{
            backgroundColor: theme.redBg,
            color: theme.redText,
            borderColor: theme.border,
          }}
          className="cq-tile p-3.5 rounded-sm border-2 flex flex-col justify-between min-w-0 overflow-hidden"
        >
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="min-w-0 flex-1">
                <FitText
                  className="font-mono text-[10px] font-bold uppercase tracking-widest opacity-85"
                  minFontSizePx={7.5}
                  maxFontSizePx={10}
                  title={copy.winTileLabel}
                >
                  {copy.winTileLabel}
                </FitText>
              </div>
              <span
                style={{ borderColor: 'currentColor' }}
                className="shrink-0 px-1.5 sm:px-2 py-0.5 rounded-sm font-mono text-[10px] sm:text-xs font-bold border whitespace-nowrap"
              >
                {eloDeltaPill}
              </span>
            </div>
            <FitText
              className="font-display font-extrabold cq-stat-lg leading-none"
              minFontSizePx={16}
              maxFontSizePx={48}
            >
              {stats.winRate}%
            </FitText>
          </div>

          <div
            style={{
              borderColor: hexToRgba(theme.redText, theme.dividerAlpha ?? 0.25),
            }}
            className="mt-4 pt-2 border-t min-w-0"
          >
            <FitText
              className="font-mono text-[11px] font-bold"
              minFontSizePx={8}
              maxFontSizePx={11}
              title={copy.winTileFooter}
            >
              {copy.winTileFooter}
            </FitText>
          </div>
        </div>
      </div>

      {/* Slot 4: Middle Row 3x */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3 mb-3">
        {/* Left: PEAK ELO */}
        <div
          style={{
            backgroundColor: theme.lavBg,
            color: theme.lavText,
            borderColor: theme.border,
          }}
          className="cq-tile p-2.5 sm:p-3 rounded-sm border-2 min-w-0 overflow-hidden space-y-1"
        >
          <FitText
            className="font-mono text-[9px] sm:text-[10px] font-bold uppercase tracking-wider opacity-80"
            minFontSizePx={7}
            maxFontSizePx={10}
          >
            PEAK ELO
          </FitText>
          <FitText
            className="font-display font-extrabold cq-stat-md leading-tight"
            minFontSizePx={11}
            maxFontSizePx={24}
          >
            {stats.peakRating > 0 ? stats.peakRating.toLocaleString('en-US') : 'UNRATED'}
          </FitText>
          <FitText
            className="font-mono text-[10px] font-bold opacity-80 uppercase"
            minFontSizePx={7}
            maxFontSizePx={10}
            title={`${stats.peakFormat.toUpperCase()} • ${stats.peakPlatform === 'lichess' ? 'LICHESS' : 'CHESS.COM'}`}
          >
            {stats.peakFormat.toUpperCase()} •{' '}
            {stats.peakPlatform === 'lichess' ? 'LICHESS' : 'CHESS.COM'}
          </FitText>
        </div>

        {/* Center: TOTAL MOVES */}
        <div
          style={{
            backgroundColor: theme.amberBg,
            color: theme.amberText,
            borderColor: theme.border,
          }}
          className="cq-tile p-2.5 sm:p-3 rounded-sm border-2 min-w-0 overflow-hidden space-y-1"
        >
          <FitText
            className="font-mono text-[9px] sm:text-[10px] font-bold uppercase tracking-wider opacity-80"
            minFontSizePx={7}
            maxFontSizePx={10}
          >
            TOTAL MOVES
          </FitText>
          <FitText
            className="font-display font-extrabold cq-stat-md leading-tight"
            minFontSizePx={11}
            maxFontSizePx={24}
          >
            {formatCompactMoves(stats.totalMoves)}
          </FitText>
          <FitText
            className="font-mono text-[10px] font-bold opacity-80"
            minFontSizePx={7}
            maxFontSizePx={10}
            title={`${stats.avgMoves}/GAME • ${stats.pawnKm}KM`}
          >
            {stats.avgMoves}/GAME • {stats.pawnKm}KM
          </FitText>
        </div>

        {/* Right: Customizable Spotlight Tile */}
        <div
          data-testid="bento-spotlight-tile"
          style={{
            backgroundColor: theme.cobaltBg,
            color: theme.cobaltText,
            borderColor: theme.border,
          }}
          className="cq-tile p-2.5 sm:p-3 rounded-sm border-2 min-w-0 overflow-hidden space-y-1"
        >
          <FitText
            className="font-mono text-[9px] sm:text-[10px] font-bold uppercase tracking-wider opacity-80"
            minFontSizePx={7}
            maxFontSizePx={10}
            title={spotlightData.label}
          >
            {spotlightData.label}
          </FitText>
          <FitText
            className="font-display font-extrabold cq-stat-md leading-tight"
            minFontSizePx={11}
            maxFontSizePx={24}
          >
            {spotlightData.value}
          </FitText>
          <FitText
            className="font-mono text-[10px] font-bold opacity-85"
            minFontSizePx={7}
            maxFontSizePx={10}
            title={spotlightData.sublabel}
          >
            {spotlightData.sublabel}
          </FitText>
        </div>
      </div>

      {/* Slot 5: Stacked Bar (OPENING DNA) */}
      <div
        style={{ backgroundColor: theme.surface, borderColor: theme.border }}
        className="p-3 rounded-sm border-2 mb-3"
      >
        <div
          style={{ color: theme.muted }}
          className="flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-widest mb-2"
        >
          <span>OPENING DNA</span>
          <span>
            {stats.openings.length > 0 ? `TOP ${stats.openings.length} FAMILIES` : 'NO DATA'}
          </span>
        </div>

        {stats.openings.length > 0 ? (
          <>
            <div
              data-testid="bento-opening-dna-bar"
              style={{ borderColor: theme.border }}
              className="w-full h-3.5 flex rounded-sm overflow-hidden mb-2 border"
            >
              {stats.openings.map((op, idx) => {
                const widthPct =
                  totalOpeningPct > 0
                    ? (Math.max(0, op.pct) / totalOpeningPct) * 100
                    : 100 / stats.openings.length;
                return (
                  <div
                    key={`${op.name}-${idx}`}
                    data-testid={`bento-dna-segment-${idx}`}
                    style={{
                      width: `${widthPct}%`,
                      backgroundColor: theme.dnaColors[idx % 5],
                    }}
                    title={`${op.name}: ${op.pct}%`}
                  />
                );
              })}
            </div>

            <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[10px]">
              {stats.openings.slice(0, 4).map((op, idx) => (
                <span key={`${op.name}-${idx}`} className="inline-flex items-center gap-1 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full inline-block shrink-0"
                    style={{ backgroundColor: theme.dnaColors[idx % 5] }}
                  />
                  <span className="truncate max-w-[150px] sm:max-w-[190px]" title={op.name}>
                    {op.name}
                  </span>
                  <strong>{op.pct}%</strong>
                </span>
              ))}
            </div>
          </>
        ) : (
          <div style={{ color: theme.muted }} className="font-mono text-[10px]">
            No classified openings
          </div>
        )}
      </div>

      {/* Slot 6: Editorial Banner */}
      <div
        data-testid="bento-editorial-banner"
        style={{ backgroundColor: theme.bannerBg, borderColor: theme.border }}
        className="px-4 py-3 rounded-sm border-2 mb-3 flex items-center justify-between gap-3 min-w-0 overflow-visible"
      >
        <span
          style={{ color: bannerLabelColor }}
          className="font-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.2em] shrink-0"
        >
          {copy.bannerLabel}
        </span>
        <div className="min-w-0 flex-1">
          <FitText
            as="span"
            testId="bento-banner-archetype"
            style={{ color: theme.bannerText }}
            className="font-serif italic text-2xl sm:text-3xl leading-none pr-2"
            align="right"
            minFontSizePx={14}
            maxFontSizePx={30}
            italicPadPx={8}
          >
            {copy.archetypeTitle}
          </FitText>
        </div>
      </div>

      {/* Slot 7: Bottom Matrix (53x7 Heatmap + Hours Played) */}
      <div
        style={{ backgroundColor: theme.surface, borderColor: theme.border }}
        className="p-3 rounded-sm border-2 mb-3 min-w-0 overflow-hidden"
      >
        <div
          style={{ color: theme.muted }}
          className="flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] font-bold uppercase tracking-widest mb-2"
        >
          <span>{cols}-WEEK BOARD MATRIX</span>
          <span>{stats.hoursPlayed.toLocaleString('en-US')} HRS PLAYED</span>
        </div>

        {hasMatrix ? (
          <div
            data-testid="bento-heatmap-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
              gridTemplateRows: 'repeat(7, minmax(0, 1fr))',
              gridAutoFlow: 'column',
              gap: '2px',
            }}
          >
            {Array.from({ length: totalMatrixCells }, (_, i) => {
              const val = i < stats.heatmapMatrix.length ? stats.heatmapMatrix[i] : null;
              const col = Math.floor(i / 7);
              const row = i % 7;

              if (val === null) {
                return (
                  <div
                    key={i}
                    data-testid="bento-heat-cell"
                    data-heat-state="null"
                    style={{
                      backgroundColor: theme.bg,
                      opacity: 0.18,
                    }}
                    className="aspect-square rounded-[1px]"
                  />
                );
              }

              if (val <= 0) {
                return (
                  <div
                    key={i}
                    data-testid="bento-heat-cell"
                    data-heat-state="0"
                    title="0 games"
                    style={{
                      backgroundColor: theme.heat[0],
                      opacity: (col + row) % 2 === 1 ? 0.85 : 1,
                    }}
                    className="aspect-square rounded-[1px]"
                  />
                );
              }

              const level = Math.min(4, Math.ceil((val / maxHeat) * 4));
              return (
                <div
                  key={i}
                  data-testid="bento-heat-cell"
                  data-heat-state={String(level)}
                  title={`${val} ${val === 1 ? 'game' : 'games'}`}
                  style={{
                    backgroundColor: theme.heat[level],
                    opacity: 1,
                  }}
                  className="aspect-square rounded-[1px]"
                />
              );
            })}
          </div>
        ) : (
          <div style={{ color: theme.muted }} className="font-mono text-[10px] py-2">
            No matrix data
          </div>
        )}
      </div>

      {/* Slot 8: Footer */}
      <div
        style={{ color: theme.muted }}
        className="flex items-center justify-between gap-2 font-mono text-[10px] uppercase tracking-widest pt-1"
      >
        <span className="shrink-0">
          {SITE_DISPLAY_HOST} // {stats.year}
        </span>
        <span className="truncate text-right min-w-0" title={stats.timeZone}>
          {stats.timeZone}
        </span>
      </div>
    </div>
  );
}
