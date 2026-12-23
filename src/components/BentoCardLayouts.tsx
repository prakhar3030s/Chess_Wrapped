import { SITE_DOMAIN } from '../config/site.js';
import type {
  BentoCopyConfig,
  ChessWrappedStats,
  SpotlightTileData,
  ThemeTokens,
} from '../types/index.js';
import {
  derivePeakMoments,
  formatCompactMoves,
  formatHandlesText,
  formatPeakBadgeText,
} from '../utils/bentoCopy.js';
import { KnightIcon } from './Icons.js';
import { FitText } from './FitText.js';

export interface LayoutCardProps {
  stats: ChessWrappedStats;
  theme: ThemeTokens;
  copy: BentoCopyConfig;
  spotlightData: SpotlightTileData;
  showAvatarImg: boolean;
  onAvatarError: () => void;
  showShadow: boolean;
  testId?: string;
}

function isDemoStats(stats: Pick<ChessWrappedStats, 'isLegend' | 'dataSource'>): boolean {
  return Boolean(stats.isLegend && stats.dataSource !== 'live');
}

function DemoSnapshotBadge({ theme, pill = false }: { theme: ThemeTokens; pill?: boolean }) {
  return (
    <span
      data-testid="bento-demo-badge"
      style={{
        backgroundColor: theme.amberBg,
        color: theme.amberText,
      }}
      className={`px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider shrink-0 ${
        pill ? 'rounded-full' : 'rounded-sm'
      }`}
    >
      DEMO SNAPSHOT
    </span>
  );
}

function AvatarBlock({
  stats,
  theme,
  showAvatarImg,
  onAvatarError,
  sizeClass,
  radiusClass,
}: {
  stats: ChessWrappedStats;
  theme: ThemeTokens;
  showAvatarImg: boolean;
  onAvatarError: () => void;
  sizeClass: string;
  radiusClass: string;
}) {
  if (showAvatarImg && stats.avatarUrl) {
    return (
      <img
        src={stats.avatarUrl}
        alt={stats.displayName}
        onError={onAvatarError}
        className={`${sizeClass} ${radiusClass} object-cover shrink-0`}
      />
    );
  }
  return (
    <div
      style={{
        backgroundColor: theme.accentTileBg ?? theme.limeBg,
        color: theme.accentTileText ?? theme.limeText,
      }}
      className={`${sizeClass} ${radiusClass} flex items-center justify-center font-display font-extrabold text-xl shrink-0`}
    >
      {stats.monogram || 'CW'}
    </div>
  );
}

function HeatmapStrip({
  stats,
  theme,
  testId,
  cellRadius = '2px',
}: {
  stats: ChessWrappedStats;
  theme: ThemeTokens;
  testId?: string;
  cellRadius?: string;
}) {
  const cols = Math.max(0, Math.floor(stats.heatmapColumns));
  const totalCells = cols * 7;
  const maxHeat = Math.max(
    1,
    ...stats.heatmapMatrix.filter((v): v is number => typeof v === 'number' && v > 0),
  );

  if (cols <= 0 || stats.heatmapMatrix.length === 0) {
    return null;
  }

  return (
    <div
      data-testid={testId ?? 'bento-heatmap-matrix'}
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
        gridTemplateRows: 'repeat(7, minmax(0, 1fr))',
        gridAutoFlow: 'column',
        gap: '3px',
      }}
      className="w-full"
    >
      {Array.from({ length: totalCells }, (_, idx) => {
        const val = stats.heatmapMatrix[idx];
        const isNull = val === null || val === undefined;
        const level = isNull || val === 0 ? 0 : Math.min(4, Math.ceil((val / maxHeat) * 4));
        const tooltip = isNull
          ? undefined
          : val <= 0
            ? '0 games'
            : `${val.toLocaleString('en-US')} ${val === 1 ? 'game' : 'games'}`;
        return (
          <div
            key={idx}
            data-testid={`bento-heatmap-cell-${idx}`}
            data-heat-state={isNull ? 'null' : String(level)}
            title={tooltip}
            style={{
              backgroundColor: theme.heat[level],
              opacity: isNull ? 0.14 : 1,
              borderRadius: cellRadius,
              aspectRatio: '1 / 1',
            }}
          />
        );
      })}
    </div>
  );
}

export function PopBentoCard(props: LayoutCardProps) {
  const { stats, theme, copy, spotlightData, showAvatarImg, onAvatarError, showShadow, testId } =
    props;
  const peaks = derivePeakMoments(stats);
  const handlesText = formatHandlesText(stats);
  const months = Array.from({ length: 12 }, (_, idx) => stats.monthlyCounts[idx] ?? 0);
  const maxMonth = Math.max(1, ...months);
  const totalOpeningPct = stats.openings.reduce((sum, op) => sum + Math.max(0, op.pct), 0);
  const isDemo = isDemoStats(stats);

  return (
    <div
      data-testid={testId ?? 'bento-summary-card'}
      data-layout="pop-bento"
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
        boxShadow: showShadow ? '0 18px 40px rgba(0,0,0,0.45)' : 'none',
      }}
      className="w-full rounded-[28px] p-5 sm:p-6 space-y-3.5 transition-colors duration-200"
    >
      {/* Header */}
      <div className="flex items-center gap-4 pb-1">
        <AvatarBlock
          stats={stats}
          theme={theme}
          showAvatarImg={showAvatarImg}
          onAvatarError={onAvatarError}
          sizeClass="w-16 h-16 sm:w-20 sm:h-20"
          radiusClass="rounded-[18px]"
        />
        <div className="min-w-0 flex-1">
          <FitText
            className="font-display font-extrabold text-3xl sm:text-4xl leading-none tracking-tight"
            minFontSizePx={18}
            maxFontSizePx={36}
          >
            My {stats.year}
          </FitText>
          <div className="flex flex-wrap items-center gap-2 mt-2 min-w-0">
            <span className="font-mono text-xs sm:text-sm text-neutral-300 truncate max-w-full">
              {handlesText}
            </span>
            <span
              style={{
                backgroundColor: theme.pillBadgeBg ?? '#FFFFFF',
                color: theme.pillBadgeText ?? '#0A0A0A',
              }}
              className="px-2.5 py-0.5 rounded-full font-mono text-[11px] font-bold shrink-0"
            >
              {stats.peakRating > 0
                ? `Peak ${stats.peakRating.toLocaleString('en-US')}`
                : 'Unrated'}
            </span>
            {isDemo && <DemoSnapshotBadge theme={theme} pill />}
          </div>
        </div>
      </div>

      {/* Top Row: 2 large vibrant rounded tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        {/* Top-Left: Acid Lime Games + 12-month bars */}
        <div
          style={{ backgroundColor: theme.limeBg, color: theme.limeText }}
          className="cq-tile rounded-[24px] p-5 flex flex-col justify-between min-h-[190px] min-w-0 overflow-hidden"
        >
          <div className="min-w-0">
            <div className="font-mono text-[11px] font-bold uppercase tracking-widest opacity-80">
              GAMES PLAYED
            </div>
            <FitText
              className="font-display font-extrabold cq-stat-lg leading-none mt-2 tracking-tight"
              minFontSizePx={18}
              maxFontSizePx={48}
            >
              {stats.totalGames.toLocaleString('en-US')}
            </FitText>
          </div>
          <div className="flex items-end gap-1.5 h-12 mt-4">
            {months.map((count, idx) => {
              const isPeak = count > 0 && count === maxMonth;
              const pctHeight =
                count === 0 ? 12 : Math.max(20, Math.round((count / maxMonth) * 100));
              return (
                <div
                  key={idx}
                  style={{
                    height: `${pctHeight}%`,
                    backgroundColor: isPeak ? '#0A0A0A' : 'rgba(10,10,10,0.28)',
                  }}
                  className="flex-1 rounded-[4px]"
                />
              );
            })}
          </div>
        </div>

        {/* Top-Right: Hot Pink Streak / Tilt + 7 pips */}
        <div
          style={{ backgroundColor: theme.redBg, color: theme.redText }}
          className="cq-tile rounded-[24px] p-5 flex flex-col justify-between min-h-[190px] min-w-0 overflow-hidden"
        >
          <div className="min-w-0">
            <FitText
              className="font-mono text-[11px] font-bold uppercase tracking-widest opacity-80"
              minFontSizePx={8}
              maxFontSizePx={11}
            >
              {copy.mode === 'roast' ? 'WIN RATE' : 'WIN RATE • STREAK'}
            </FitText>
            <FitText
              className="font-display font-extrabold cq-stat-lg leading-none mt-2 tracking-tight"
              minFontSizePx={18}
              maxFontSizePx={48}
            >
              {stats.winRate}%
            </FitText>
            <FitText
              className="font-mono text-xs font-bold mt-1.5 opacity-85"
              minFontSizePx={8.5}
              maxFontSizePx={12}
              title={
                copy.mode === 'roast'
                  ? copy.winTileFooter
                  : `Best streak: ${peaks.longestStreakDays} ${peaks.longestStreakDays === 1 ? 'day' : 'days'}`
              }
            >
              {copy.mode === 'roast'
                ? copy.winTileFooter
                : `Best streak: ${peaks.longestStreakDays} ${peaks.longestStreakDays === 1 ? 'day' : 'days'}`}
            </FitText>
          </div>
          <div className="flex items-center gap-1.5 mt-4" data-testid="pop-streak-pips">
            {Array.from({ length: 7 }, (_, i) => {
              const filled = i < Math.min(7, Math.max(0, peaks.longestStreakDays));
              return (
                <div
                  key={i}
                  data-filled={filled ? 'true' : 'false'}
                  style={{
                    backgroundColor: theme.redText,
                    opacity: filled ? 1 : 0.25,
                  }}
                  className="flex-1 h-5 rounded-[6px]"
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Middle Row: 3 color-blocked tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div
          style={{ backgroundColor: theme.lavBg, color: theme.lavText }}
          className="cq-tile rounded-[22px] p-3 sm:p-4 flex flex-col justify-between min-h-[110px] min-w-0 overflow-hidden"
        >
          <FitText
            className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-80"
            minFontSizePx={8}
            maxFontSizePx={10}
          >
            PEAK ELO
          </FitText>
          <FitText
            className="font-display font-extrabold cq-stat-md leading-tight"
            minFontSizePx={12}
            maxFontSizePx={26}
          >
            {stats.peakRating > 0 ? stats.peakRating.toLocaleString('en-US') : '—'}
          </FitText>
        </div>

        <div
          style={{ backgroundColor: theme.amberBg, color: theme.amberText }}
          className="cq-tile rounded-[22px] p-3 sm:p-4 flex flex-col justify-between min-h-[110px] min-w-0 overflow-hidden"
        >
          <FitText
            className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-80"
            minFontSizePx={8}
            maxFontSizePx={10}
          >
            MOVES
          </FitText>
          <FitText
            className="font-display font-extrabold cq-stat-md leading-tight"
            minFontSizePx={12}
            maxFontSizePx={28}
          >
            {formatCompactMoves(stats.totalMoves)}
          </FitText>
        </div>

        <div
          data-testid="bento-spotlight-tile"
          style={{ backgroundColor: theme.cobaltBg, color: theme.cobaltText }}
          className="cq-tile rounded-[22px] p-3 sm:p-4 flex flex-col justify-between min-h-[110px] min-w-0 relative overflow-hidden"
        >
          <div className="flex items-start justify-between gap-1 min-w-0">
            <div className="min-w-0 flex-1">
              <FitText
                className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-90"
                minFontSizePx={7.5}
                maxFontSizePx={10}
                title={spotlightData.label}
              >
                {spotlightData.label}
              </FitText>
            </div>
            <span aria-hidden="true" className="text-base leading-none shrink-0">
              ✦
            </span>
          </div>
          <FitText
            className="font-display font-extrabold cq-stat-md leading-tight"
            minFontSizePx={12}
            maxFontSizePx={26}
          >
            {spotlightData.value}
          </FitText>
        </div>
      </div>

      {/* Opening DNA Pill Bar */}
      <div className="space-y-2 pt-1">
        <div className="flex items-center justify-between font-mono text-[11px] font-bold uppercase tracking-widest text-neutral-300">
          <span>OPENINGS</span>
          <KnightIcon className="w-3.5 h-3.5" />
        </div>
        <div className="w-full h-4 flex rounded-full overflow-hidden bg-neutral-900">
          {stats.openings.slice(0, 5).map((op, i) => (
            <div
              key={op.name}
              style={{
                width: `${totalOpeningPct > 0 ? (Math.max(0, op.pct) / totalOpeningPct) * 100 : 20}%`,
                backgroundColor: theme.dnaColors[i % theme.dnaColors.length],
              }}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-neutral-200">
          {stats.openings.slice(0, 5).map((op, i) => (
            <span key={op.name} className="inline-flex items-center gap-1.5">
              <span
                style={{ backgroundColor: theme.dnaColors[i % theme.dnaColors.length] }}
                className="w-2.5 h-2.5 rounded-[3px] inline-block"
              />
              <span>
                {op.name} <strong className="opacity-75">{op.pct}%</strong>
              </span>
            </span>
          ))}
        </div>
      </div>

      {/* Outlined Pill Banner */}
      <div
        data-testid="bento-editorial-banner"
        style={{ borderColor: 'rgba(255,255,255,0.72)' }}
        className="rounded-[16px] border-[1.5px] px-4 py-3 flex items-center justify-between gap-3 min-w-0 overflow-hidden"
      >
        <span className="font-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.2em] text-neutral-300 shrink-0">
          {copy.bannerLabel}
        </span>
        <div className="min-w-0 flex-1">
          <FitText
            as="span"
            className="font-display font-extrabold text-xl sm:text-2xl text-white"
            align="right"
            minFontSizePx={12}
            maxFontSizePx={24}
          >
            {copy.archetypeTitle}
          </FitText>
        </div>
      </div>

      {/* Heatmap */}
      <div className="pt-1">
        <HeatmapStrip stats={stats} theme={theme} />
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between pt-1 font-mono text-xs text-neutral-200">
        <span className="inline-flex items-center gap-2 font-bold">
          <span className="w-4 h-4 rounded-[4px] bg-white inline-block" />
          {SITE_DOMAIN}
        </span>
        <span className="tracking-widest opacity-80">WRAPPED {stats.year}</span>
      </div>
    </div>
  );
}

export function HeroGridCard(props: LayoutCardProps) {
  const { stats, theme, copy, spotlightData, showAvatarImg, onAvatarError, showShadow, testId } =
    props;
  const peaks = derivePeakMoments(stats);
  const handlesText = formatHandlesText(stats);
  const accentBg = theme.accentTileBg ?? theme.limeBg;
  const accentFg = theme.accentTileText ?? theme.limeText;
  const isDemo = isDemoStats(stats);
  const secondaryOpenings = stats.openings
    .slice(1, 5)
    .map((o) => o.name.toUpperCase())
    .join(' • ');

  const gridItems = [
    { label: 'BEST STREAK', value: `${peaks.longestStreakDays} days`, filled: true },
    { label: spotlightData.label, value: spotlightData.value, filled: false },
    { label: 'BEST MONTH', value: peaks.bestMonth, filled: false },
    { label: 'BEST DAY', value: peaks.bestDay, filled: false },
    { label: 'TOP OPENING', value: stats.openings[0]?.name ?? 'Unclassified', filled: false },
    { label: copy.bannerLabel, value: copy.archetypeTitle, filled: true },
  ];

  return (
    <div
      data-testid={testId ?? 'bento-summary-card'}
      data-layout="hero-grid"
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
        boxShadow: showShadow ? '0 18px 40px rgba(0,0,0,0.38)' : 'none',
      }}
      className="w-full rounded-[28px] p-5 sm:p-6 space-y-5 transition-colors duration-200"
    >
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <AvatarBlock
            stats={stats}
            theme={theme}
            showAvatarImg={showAvatarImg}
            onAvatarError={onAvatarError}
            sizeClass="w-10 h-10"
            radiusClass="rounded-[10px]"
          />
          <span className="font-mono text-xs sm:text-sm font-bold truncate">{handlesText}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {isDemo && <DemoSnapshotBadge theme={theme} />}
          <span className="font-mono text-xs sm:text-sm font-bold opacity-85">{stats.year}</span>
        </div>
      </div>

      {/* Hero Statement */}
      <div className="cq-tile space-y-1 min-w-0 overflow-hidden">
        <div className="font-display font-bold text-xl sm:text-2xl leading-tight">
          This year I played
        </div>
        <FitText
          style={{ color: accentBg }}
          className="font-display font-extrabold cq-stat-hero leading-[0.95] tracking-tight"
          minFontSizePx={24}
          maxFontSizePx={72}
        >
          {stats.totalGames.toLocaleString('en-US')}
        </FitText>
        <FitText
          className="font-display font-bold text-xl sm:text-2xl leading-tight"
          minFontSizePx={12}
          maxFontSizePx={24}
        >
          games. {formatPeakBadgeText(stats)}.
        </FitText>
      </div>

      {/* 2x3 Alternating Grid (Diagonal corners filled) */}
      <div className="grid grid-cols-2 gap-3">
        {gridItems.map((item, idx) => (
          <div
            key={item.label + idx}
            data-testid={
              idx === 1 ? 'bento-spotlight-tile' : idx === 5 ? 'bento-editorial-banner' : undefined
            }
            style={
              item.filled
                ? { backgroundColor: accentBg, color: accentFg }
                : {
                    backgroundColor: theme.surface,
                    color: theme.text,
                    border: `1.5px solid ${theme.border}`,
                  }
            }
            className="cq-tile rounded-[18px] p-3 sm:p-4 min-h-[86px] flex flex-col justify-between min-w-0 overflow-hidden"
          >
            <FitText
              style={{
                color: item.filled ? accentFg : theme.muted,
                opacity: item.filled ? 0.78 : 1,
              }}
              className="font-mono text-[10px] font-bold uppercase tracking-widest"
              minFontSizePx={7.5}
              maxFontSizePx={10}
              title={item.label}
            >
              {item.label}
            </FitText>
            <FitText
              className="font-display font-extrabold cq-stat-md leading-tight mt-1"
              minFontSizePx={11}
              maxFontSizePx={20}
              title={item.value}
            >
              {item.value}
            </FitText>
          </div>
        ))}
      </div>

      {/* Secondary Openings Line */}
      {secondaryOpenings && (
        <div
          style={{ color: theme.muted }}
          className="font-mono text-[11px] font-bold uppercase tracking-wider truncate"
        >
          ALSO: {secondaryOpenings}
        </div>
      )}

      {/* Heatmap */}
      <HeatmapStrip stats={stats} theme={theme} />

      {/* Footer */}
      <div className="flex items-center justify-between font-mono text-xs pt-1">
        <span className="inline-flex items-center gap-2 font-bold">
          <span
            style={{ backgroundColor: theme.text }}
            className="w-4 h-4 rounded-[4px] inline-block"
          />
          {SITE_DOMAIN}
        </span>
        <span className="tracking-widest opacity-80">WRAPPED {stats.year}</span>
      </div>
    </div>
  );
}

export function EditorialPosterCard(props: LayoutCardProps) {
  const { stats, theme, copy, spotlightData, showAvatarImg, onAvatarError, showShadow, testId } =
    props;
  const peaks = derivePeakMoments(stats);
  const handlesText = formatHandlesText(stats);
  const ruleColor = theme.dividerColor ?? theme.text;
  const isDemo = isDemoStats(stats);

  return (
    <div
      data-testid={testId ?? 'bento-summary-card'}
      data-layout="editorial-poster"
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
        boxShadow: showShadow ? '0 18px 40px rgba(0,0,0,0.3)' : 'none',
      }}
      className="w-full rounded-[28px] p-5 sm:p-7 space-y-5 transition-colors duration-200"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0 flex-1">
          <AvatarBlock
            stats={stats}
            theme={theme}
            showAvatarImg={showAvatarImg}
            onAvatarError={onAvatarError}
            sizeClass="w-16 h-16"
            radiusClass="rounded-[18px]"
          />
          <div className="min-w-0 flex-1">
            <FitText
              className="font-display font-extrabold text-3xl sm:text-4xl leading-none tracking-tight"
              minFontSizePx={18}
              maxFontSizePx={36}
            >
              My {stats.year}
            </FitText>
            <div className="font-mono text-xs sm:text-sm font-bold mt-1 truncate">
              {handlesText}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {isDemo && <DemoSnapshotBadge theme={theme} pill />}
          <span
            style={{
              backgroundColor: theme.pillBadgeBg ?? '#0A0A0A',
              color: theme.pillBadgeText ?? '#FFFFFF',
            }}
            className="px-3.5 py-1.5 rounded-full font-mono text-xs font-bold shrink-0"
          >
            {stats.peakRating > 0 ? `Peak ${stats.peakRating.toLocaleString('en-US')}` : 'Unrated'}
          </span>
        </div>
      </div>

      {/* Top Heatmap Band */}
      <HeatmapStrip stats={stats} theme={theme} />

      {/* 2-Column Editorial Split (no card boxes) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 pt-1">
        <div className="space-y-2">
          <div
            style={{ color: theme.muted }}
            className="font-mono text-[11px] font-bold uppercase tracking-widest"
          >
            TOP OPENINGS
          </div>
          <ol className="space-y-1">
            {stats.openings.slice(0, 5).map((op, i) => (
              <li
                key={op.name}
                className="font-display font-extrabold text-base sm:text-lg truncate"
              >
                <span className="font-mono text-xs opacity-65 mr-2">{i + 1}</span>
                {op.name}
              </li>
            ))}
          </ol>
        </div>
        <div className="space-y-3">
          <div
            style={{ color: theme.muted }}
            className="font-mono text-[11px] font-bold uppercase tracking-widest"
          >
            PEAK MOMENTS
          </div>
          <div>
            <div className="font-display font-extrabold text-lg sm:text-xl leading-tight">
              {peaks.bestMonth}
            </div>
            <div style={{ color: theme.muted }} className="font-sans text-xs font-medium">
              Best month
            </div>
          </div>
          <div>
            <div className="font-display font-extrabold text-lg sm:text-xl leading-tight">
              {peaks.bestDay}
            </div>
            <div style={{ color: theme.muted }} className="font-sans text-xs font-medium">
              Best day
            </div>
          </div>
          <div data-testid="bento-editorial-banner">
            <div className="font-display font-extrabold text-base sm:text-lg leading-tight truncate">
              {copy.archetypeTitle}
            </div>
            <div style={{ color: theme.muted }} className="font-sans text-xs font-medium">
              {copy.bannerLabel}
            </div>
          </div>
        </div>
      </div>

      {/* Horizontal Rule Metric Stack */}
      <div className="pt-1">
        <div
          style={{ borderColor: ruleColor }}
          className="border-t-[1.5px] py-3 flex items-center justify-between gap-3 min-w-0 overflow-hidden"
        >
          <span className="font-mono text-xs font-bold uppercase tracking-widest shrink-0">
            GAMES PLAYED
          </span>
          <div className="min-w-0 flex-1 cq-tile">
            <FitText
              as="span"
              className="font-display font-extrabold cq-stat-rule leading-none tracking-tight"
              align="right"
              minFontSizePx={16}
              maxFontSizePx={48}
            >
              {stats.totalGames.toLocaleString('en-US')}
            </FitText>
          </div>
        </div>
        <div
          style={{ borderColor: ruleColor }}
          className="border-t-[1.5px] py-3 flex items-center justify-between gap-3 min-w-0 overflow-hidden"
        >
          <span className="font-mono text-xs font-bold uppercase tracking-widest shrink-0">
            {copy.winTileLabel}
          </span>
          <div className="min-w-0 flex-1 cq-tile">
            <FitText
              as="span"
              className="font-display font-extrabold cq-stat-rule leading-none tracking-tight"
              align="right"
              minFontSizePx={16}
              maxFontSizePx={48}
            >
              {stats.winRate}%
            </FitText>
          </div>
        </div>
        <div
          data-testid="bento-spotlight-tile"
          style={{ borderColor: ruleColor }}
          className="border-t-[1.5px] py-3 flex items-center justify-between gap-3 min-w-0 overflow-hidden"
        >
          <span className="font-mono text-xs font-bold uppercase tracking-widest shrink-0">
            {spotlightData.label}
          </span>
          <div className="min-w-0 flex-1 cq-tile">
            <FitText
              as="span"
              className="font-display font-extrabold cq-stat-rule leading-none tracking-tight"
              align="right"
              minFontSizePx={16}
              maxFontSizePx={48}
              title={spotlightData.value}
            >
              {spotlightData.value}
            </FitText>
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between font-mono text-xs pt-1">
        <span className="inline-flex items-center gap-2 font-bold">
          <span
            style={{ backgroundColor: theme.text }}
            className="w-4 h-4 rounded-[4px] inline-block"
          />
          {SITE_DOMAIN}
        </span>
        <span className="tracking-widest opacity-80">WRAPPED {stats.year}</span>
      </div>
    </div>
  );
}

export function CarbonGlassCard(props: LayoutCardProps) {
  const { stats, theme, copy, spotlightData, showAvatarImg, onAvatarError, showShadow, testId } =
    props;
  const peaks = derivePeakMoments(stats);
  const handlesText = formatHandlesText(stats);
  const dotColor = theme.statusDotColor ?? '#38E176';
  const isDemo = isDemoStats(stats);

  const tiles = [
    {
      label: 'Peak rating',
      value:
        stats.peakRating > 0
          ? `${stats.peakRating.toLocaleString('en-US')} ${stats.peakFormat}`
          : 'Unrated',
    },
    { label: 'Longest streak', value: `${peaks.longestStreakDays} days` },
    { label: 'Total games', value: stats.totalGames.toLocaleString('en-US') },
    { label: 'Most active month', value: peaks.bestMonth },
    { label: 'Most active day', value: peaks.bestDay },
    { label: spotlightData.label, value: spotlightData.value },
    { label: 'Top opening', value: stats.openings[0]?.name ?? 'Unclassified' },
    { label: 'Chess class', value: copy.archetypeTitle },
  ];

  return (
    <div
      data-testid={testId ?? 'bento-summary-card'}
      data-layout="carbon-glass"
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
        backgroundImage:
          'radial-gradient(circle at 50% 45%, rgba(56,225,118,0.06) 0%, transparent 65%), linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)',
        backgroundSize: '100% 100%, 36px 36px, 36px 36px',
        borderColor: 'rgba(255,255,255,0.12)',
        boxShadow: showShadow ? '0 20px 50px rgba(0,0,0,0.55)' : 'none',
      }}
      className="w-full rounded-[28px] border p-5 sm:p-6 space-y-4 transition-colors duration-200"
    >
      {/* Header with circular avatar */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-4 min-w-0">
          <AvatarBlock
            stats={stats}
            theme={theme}
            showAvatarImg={showAvatarImg}
            onAvatarError={onAvatarError}
            sizeClass="w-16 h-16 ring-1 ring-white/20"
            radiusClass="rounded-full"
          />
          <div className="min-w-0 flex-1">
            <FitText
              className="font-sans font-bold text-2xl sm:text-3xl leading-tight"
              minFontSizePx={14}
              maxFontSizePx={30}
              title={handlesText}
            >
              {handlesText}
            </FitText>
            <div style={{ color: theme.muted }} className="font-sans text-sm">
              {stats.year} Year in Chess
            </div>
          </div>
        </div>
        {isDemo && <DemoSnapshotBadge theme={theme} pill />}
      </div>

      {/* Full-width Heatmap Glass Card */}
      <div
        style={{
          backgroundColor: 'rgba(20,24,22,0.88)',
          borderColor: 'rgba(255,255,255,0.10)',
        }}
        className="rounded-[20px] border p-4 space-y-2.5"
      >
        <HeatmapStrip stats={stats} theme={theme} cellRadius="3px" />
        <div style={{ color: theme.muted }} className="font-sans text-xs">
          {formatCompactMoves(stats.totalMoves)} moves across{' '}
          {stats.totalGames.toLocaleString('en-US')} games in {stats.year}
        </div>
      </div>

      {/* 2x4 Uniform Dark Glass Grid */}
      <div className="grid grid-cols-2 gap-3">
        {tiles.map((tile, idx) => (
          <div
            key={tile.label}
            data-testid={
              idx === 5 ? 'bento-spotlight-tile' : idx === 7 ? 'bento-editorial-banner' : undefined
            }
            style={{
              backgroundColor: 'rgba(20,24,22,0.88)',
              borderColor: 'rgba(255,255,255,0.09)',
            }}
            className="cq-tile rounded-[18px] border p-3 sm:p-4 space-y-1.5 min-w-0 overflow-hidden"
          >
            <div
              className="flex items-center gap-2 font-sans text-xs min-w-0"
              style={{ color: theme.muted }}
            >
              <span
                style={{ backgroundColor: dotColor }}
                className="w-1.5 h-1.5 rounded-full inline-block shrink-0"
              />
              <span className="truncate">{tile.label}</span>
            </div>
            <FitText
              className="font-sans font-bold text-xl sm:text-2xl text-white leading-tight"
              minFontSizePx={11}
              maxFontSizePx={24}
              title={tile.value}
            >
              {tile.value}
            </FitText>
          </div>
        ))}
      </div>

      {/* Footer */}
      <div
        style={{ color: theme.muted }}
        className="flex items-center justify-between font-sans text-xs pt-1"
      >
        <span>{SITE_DOMAIN}</span>
        <span>Chess Wrapped {stats.year}</span>
      </div>
    </div>
  );
}
