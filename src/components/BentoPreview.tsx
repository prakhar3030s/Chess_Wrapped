import { THEME_ORDER, THEMES } from '../themes/tokens.js';
import type { ChessWrappedStats, ThemeId } from '../types/index.js';
import { sfx } from '../utils/sfx.js';
import { syncUrlSearchParams } from '../utils/urlParams.js';

export interface BentoPreviewProps {
  stats: ChessWrappedStats;
  themeId: ThemeId;
  activeHandles?: { cc: string; li: string };
  onSelectTheme: (themeId: ThemeId) => void;
  onReplayStory: () => void;
  onBackHome: () => void;
}

export function BentoPreview({
  stats,
  themeId,
  activeHandles,
  onSelectTheme,
  onReplayStory,
  onBackHome,
}: BentoPreviewProps) {
  const theme = THEMES[themeId];
  const topOpening = stats.openings[0];

  const handleThemeSelect = (nextTheme: ThemeId) => {
    sfx.playClockTick();
    const handles = activeHandles ?? {
      cc: stats.isLegend ? '' : stats.chessComHandle,
      li: stats.isLegend ? '' : stats.lichessHandle,
    };
    syncUrlSearchParams({
      cc: handles.cc,
      li: handles.li,
      y: stats.year,
      theme: nextTheme,
    });
    onSelectTheme(nextTheme);
  };

  const handleReplay = () => {
    sfx.playPieceSnap();
    onReplayStory();
  };

  const handleBack = () => {
    sfx.playClockTick();
    onBackHome();
  };

  return (
    <section
      data-testid="bento-preview"
      data-theme={theme.id}
      className="max-w-4xl mx-auto space-y-6 animate-slide-in"
    >
      {/* Top Controls Bar: 4-Theme Switcher Pills */}
      <div className="bg-neutral-950 border-2 border-neutral-800 p-4 rounded-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Bento theme">
          <span className="font-mono text-[11px] text-neutral-400 uppercase tracking-wider mr-1">
            THEME:
          </span>
          {THEME_ORDER.map((id) => {
            const preset = THEMES[id];
            const isSelected = id === themeId;
            return (
              <button
                key={id}
                type="button"
                data-testid={`bento-theme-btn-${id}`}
                aria-pressed={isSelected}
                onClick={() => handleThemeSelect(id)}
                style={
                  isSelected
                    ? {
                        backgroundColor: preset.limeBg,
                        color: preset.limeText,
                        borderColor: preset.outerBorder,
                      }
                    : {
                        backgroundColor: preset.bg,
                        color: preset.text,
                        borderColor: preset.border,
                      }
                }
                className="px-3 py-1.5 font-mono text-xs font-bold uppercase rounded-sm border-2 transition-all cursor-pointer"
              >
                {preset.name}
              </button>
            );
          })}
        </div>

        <span
          style={{
            backgroundColor: theme.bannerBg,
            color: theme.bannerText,
            borderColor: theme.border,
          }}
          className="px-2.5 py-1 border font-mono text-[10px] font-bold uppercase rounded-sm"
        >
          {stats.year} PREVIEW
        </span>
      </div>

      {/* Phase 2 Bento Preview Summary Card */}
      <div
        data-testid="bento-summary-card"
        style={{
          backgroundColor: theme.bg,
          color: theme.text,
          borderColor: theme.outerBorder,
          boxShadow: `6px 6px 0 ${theme.outerBorder}`,
        }}
        className="w-full rounded-sm p-5 sm:p-6 border-2 space-y-5 transition-colors duration-200"
      >
        {/* Player Identity Header */}
        <div
          style={{ borderColor: theme.border }}
          className="flex flex-wrap items-center justify-between gap-4 border-b-2 pb-4"
        >
          <div className="flex items-center gap-3.5">
            <div
              style={{
                backgroundColor: theme.limeBg,
                color: theme.limeText,
                borderColor: theme.outerBorder,
              }}
              className="w-12 h-12 border-2 rounded-sm flex items-center justify-center font-display font-extrabold text-xl"
            >
              {stats.monogram}
            </div>
            <div>
              <div
                style={{ color: theme.muted }}
                className="font-mono text-[10px] uppercase tracking-widest"
              >
                CHESS WRAPPED // {stats.year}
              </div>
              <h2 className="font-display font-extrabold text-2xl sm:text-3xl uppercase leading-tight">
                {stats.displayName}
              </h2>
              <div
                style={{ color: theme.muted }}
                className="font-mono text-xs mt-0.5 flex flex-wrap gap-2"
              >
                {stats.chessComHandle && <span>CHESS.COM @{stats.chessComHandle}</span>}
                {stats.chessComHandle && stats.lichessHandle && <span>•</span>}
                {stats.lichessHandle && <span>LICHESS @{stats.lichessHandle}</span>}
              </div>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <div
              style={{ color: theme.muted }}
              className="font-mono text-[10px] uppercase tracking-widest"
            >
              ARCHETYPE
            </div>
            <div className="font-serif italic text-3xl sm:text-4xl leading-none mt-1">
              {stats.archetype.name}
            </div>
          </div>
        </div>

        {/* Key Bento Summary Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div
            style={{ backgroundColor: theme.surface, borderColor: theme.border }}
            className="p-3.5 border-2 rounded-sm"
          >
            <div style={{ color: theme.muted }} className="font-mono text-[10px] uppercase">
              TOTAL GAMES
            </div>
            <div className="font-display font-extrabold text-2xl mt-1">
              {stats.totalGames.toLocaleString()}
            </div>
            <div style={{ color: theme.muted }} className="font-mono text-[11px] mt-0.5">
              {stats.winRate}% WIN RATE
            </div>
          </div>

          <div
            style={{ backgroundColor: theme.surface, borderColor: theme.border }}
            className="p-3.5 border-2 rounded-sm"
          >
            <div style={{ color: theme.muted }} className="font-mono text-[10px] uppercase">
              PEAK RATING
            </div>
            <div className="font-display font-extrabold text-2xl mt-1">
              {stats.peakRating > 0 ? stats.peakRating.toLocaleString() : 'UNRATED'}
            </div>
            <div style={{ color: theme.muted }} className="font-mono text-[11px] mt-0.5">
              {stats.peakFormat.toUpperCase()} •{' '}
              {stats.peakPlatform === 'lichess' ? 'LICHESS' : 'CHESS.COM'}
            </div>
          </div>

          <div
            style={{ backgroundColor: theme.surface, borderColor: theme.border }}
            className="p-3.5 border-2 rounded-sm"
          >
            <div style={{ color: theme.muted }} className="font-mono text-[10px] uppercase">
              TOTAL MOVES
            </div>
            <div className="font-display font-extrabold text-2xl mt-1">
              {stats.totalMoves.toLocaleString()}
            </div>
            <div style={{ color: theme.muted }} className="font-mono text-[11px] mt-0.5">
              {stats.pawnKm} KM MARCHED
            </div>
          </div>

          <div
            style={{ backgroundColor: theme.surface, borderColor: theme.border }}
            className="p-3.5 border-2 rounded-sm"
          >
            <div style={{ color: theme.muted }} className="font-mono text-[10px] uppercase">
              TOP OPENING
            </div>
            <div className="font-serif italic text-xl leading-tight mt-1 truncate">
              {topOpening ? topOpening.name : 'Unclassified'}
            </div>
            <div style={{ color: theme.muted }} className="font-mono text-[11px] mt-0.5">
              {topOpening ? `${topOpening.winRate}% W • ${topOpening.games} GM` : '0 classified'}
            </div>
          </div>
        </div>

        {/* Worst Tilt & Archetype Roast Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            style={{ backgroundColor: theme.surface, borderColor: theme.border }}
            className="p-4 border-2 rounded-sm"
          >
            <div style={{ color: theme.muted }} className="font-mono text-[10px] uppercase">
              VERDICT
            </div>
            <p className="text-sm leading-relaxed mt-1.5">{stats.archetype.roast}</p>
          </div>

          <div
            style={{
              backgroundColor: theme.redBg,
              color: theme.redText,
              borderColor: theme.border,
            }}
            className="p-4 border-2 rounded-sm flex flex-col justify-between"
          >
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider opacity-90">
              WORST TILT SPIRAL
            </div>
            {stats.worstTilt.losses >= 2 ? (
              <div className="mt-1">
                <div className="font-display font-extrabold text-xl">
                  {stats.worstTilt.losses} LOSSES IN {stats.worstTilt.minutes} MIN
                </div>
                <div className="font-mono text-xs mt-1 opacity-90">
                  {stats.worstTilt.dateStr}
                  {stats.worstTilt.eloDrop > 0 ? ` • -${stats.worstTilt.eloDrop} ELO` : ''}
                </div>
              </div>
            ) : (
              <div className="font-mono text-sm font-bold mt-2">No tilt spirals detected</div>
            )}
          </div>
        </div>

        {/* Phase 3 Handoff Banner */}
        <div
          data-testid="phase3-banner"
          style={{
            backgroundColor: theme.bannerBg,
            color: theme.bannerText,
            borderColor: theme.border,
          }}
          className="p-3.5 border-2 rounded-sm text-center font-mono text-xs font-bold uppercase tracking-wider"
        >
          Full Bento Studio &amp; 1:1 / 9:16 PNG Exporter — Coming in Phase 3
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
        <button
          type="button"
          data-testid="replay-story-btn"
          onClick={handleReplay}
          className="px-4 py-2.5 bg-neutral-900 border-2 border-neutral-700 hover:border-limeclock text-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
        >
          ↺ Replay 7-Slide Story
        </button>

        <button
          type="button"
          data-testid="back-home-btn"
          onClick={handleBack}
          className="px-4 py-2.5 bg-limeclock text-pitch border-2 border-pitch font-mono text-xs font-bold uppercase tracking-wider rounded-sm brutal-btn cursor-pointer"
        >
          + Run Another Player
        </button>
      </div>
    </section>
  );
}
