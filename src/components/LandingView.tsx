import type { FormEvent } from 'react';
import { SAMPLE_LEGENDS, type SampleLegendEntry } from '../data/sampleLegends.js';
import type { LegendDataSource, LegendId } from '../types/index.js';
import { sfx } from '../utils/sfx.js';

export interface LandingViewProps {
  chessComInput: string;
  lichessInput: string;
  seasonYear: 2025 | 2026;
  timeZone: string;
  errorMessage: string | null;
  isLoading: boolean;
  onChessComChange: (value: string) => void;
  onLichessChange: (value: string) => void;
  onSeasonYearChange: (year: 2025 | 2026) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onSelectLegend: (legend: SampleLegendEntry) => void;
  legendEntries?: readonly SampleLegendEntry[];
  legendSources?: Partial<Record<LegendId, { source: LegendDataSource; verifiedAt?: string }>>;
  refreshingLegendId?: LegendId | null;
  onSelectLegendBento?: (legend: SampleLegendEntry) => void;
  onRefreshLegend?: (legendId: LegendId) => void;
}

const FEATURE_BADGES = [
  '7-Slide Story',
  '4 Bento Themes',
  '1:1 & 9:16 PNG Export',
  '2 AM Tilt Forensics',
] as const;

export function LandingView({
  chessComInput,
  lichessInput,
  seasonYear,
  timeZone,
  errorMessage,
  isLoading,
  onChessComChange,
  onLichessChange,
  onSeasonYearChange,
  onSubmit,
  onSelectLegend,
  legendEntries = SAMPLE_LEGENDS,
  legendSources,
  refreshingLegendId = null,
  onSelectLegendBento,
  onRefreshLegend,
}: LandingViewProps) {
  const liveCount = legendEntries.reduce((acc, entry) => {
    const src = legendSources?.[entry.id]?.source ?? 'sample';
    return src === 'live' ? acc + 1 : acc;
  }, 0);
  const isAnyRefreshing = refreshingLegendId !== null && refreshingLegendId !== undefined;
  return (
    <section className="space-y-12">
      {/* Hero + Lookup Form Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Hero Copy */}
        <div className="lg:col-span-7 space-y-5">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-neutral-900 border-2 border-limeclock/60 rounded-sm font-mono text-xs uppercase tracking-widest text-limeclock">
            <span>●</span> {seasonYear} EDITION • CHESS.COM + LICHESS UNIFIED
          </div>

          <h1 className="font-display font-extrabold text-4xl sm:text-6xl lg:text-[64px] leading-[0.95] tracking-tight uppercase text-ivory">
            YOUR {seasonYear} IN <span className="text-limeclock">64 SQUARES.</span>
          </h1>

          <p className="text-neutral-300 text-base sm:text-lg max-w-xl leading-relaxed">
            Every brilliant opening, every{' '}
            <span className="font-serif italic text-xl text-flagred">2 AM tilt spiral</span>, every
            shameless flag win. Powered 100% by free public Chess.com &amp; Lichess APIs—zero
            logins, zero extensions.
          </p>

          <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px] uppercase tracking-wider">
            {FEATURE_BADGES.map((badge) => (
              <span
                key={badge}
                className="px-2.5 py-1 bg-neutral-900 border border-neutral-700 text-neutral-300 rounded-sm"
              >
                {badge}
              </span>
            ))}
          </div>
        </div>

        {/* Right Input Form Card */}
        <div className="lg:col-span-5 bg-neutral-950 border-2 border-ivory shadow-[6px_6px_0px_#C8F92E] p-6 rounded-sm">
          <div className="flex items-center justify-between border-b-2 border-neutral-800 pb-3 mb-5">
            <span className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
              ENTER HANDLE(S)
            </span>
            <span className="font-mono text-[11px] text-neutral-400">EITHER OR BOTH</span>
          </div>

          <form data-testid="solo-lookup-form" onSubmit={onSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="input-chesscom"
                className="block font-mono text-xs font-bold uppercase tracking-wider text-neutral-300 mb-1.5"
              >
                Chess.com Username
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-limeclock font-bold">
                  @
                </span>
                <input
                  id="input-chesscom"
                  data-testid="input-chesscom"
                  type="text"
                  value={chessComInput}
                  onChange={(e) => onChessComChange(e.target.value)}
                  placeholder="e.g. Hikaru, GothamChess"
                  autoComplete="off"
                  className="w-full pl-8 pr-3 py-3 bg-neutral-900 border-2 border-neutral-700 focus:border-limeclock focus:outline-none font-mono text-sm text-ivory placeholder-neutral-500 rounded-sm transition-colors"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="input-lichess"
                className="block font-mono text-xs font-bold uppercase tracking-wider text-neutral-300 mb-1.5"
              >
                Lichess Username
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-cobalt font-bold">
                  @
                </span>
                <input
                  id="input-lichess"
                  data-testid="input-lichess"
                  type="text"
                  value={lichessInput}
                  onChange={(e) => onLichessChange(e.target.value)}
                  placeholder="e.g. DrNykterstein, EricRosen"
                  autoComplete="off"
                  className="w-full pl-8 pr-3 py-3 bg-neutral-900 border-2 border-neutral-700 focus:border-cobalt focus:outline-none font-mono text-sm text-ivory placeholder-neutral-500 rounded-sm transition-colors"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex-1">
                <label
                  htmlFor="select-year"
                  className="block font-mono text-[11px] font-bold uppercase tracking-wider text-neutral-400 mb-1"
                >
                  Season Year
                </label>
                <select
                  id="select-year"
                  data-testid="select-year"
                  value={String(seasonYear)}
                  onChange={(e) => onSeasonYearChange(e.target.value === '2025' ? 2025 : 2026)}
                  className="w-full px-3 py-2.5 bg-neutral-900 border-2 border-neutral-700 focus:border-limeclock focus:outline-none font-mono text-sm text-ivory rounded-sm"
                >
                  <option value="2026">2026 (Current)</option>
                  <option value="2025">2025 (Full Year)</option>
                </select>
              </div>
              <div className="flex-1 text-right self-end pb-1">
                <span className="font-mono text-[10px] text-neutral-500 uppercase block">
                  Timezone
                </span>
                <span
                  data-testid="timezone-badge"
                  className="font-mono text-xs text-neutral-300 truncate block"
                >
                  {timeZone}
                </span>
              </div>
            </div>

            {errorMessage && (
              <div
                data-testid="lookup-error"
                role="alert"
                className="px-3 py-2.5 bg-flagred/15 border-2 border-flagred text-ivory font-mono text-xs font-bold rounded-sm"
              >
                {errorMessage}
              </div>
            )}

            <button
              type="submit"
              data-testid="submit-lookup-btn"
              disabled={isLoading}
              className="w-full py-3.5 px-4 bg-limeclock text-pitch font-display font-extrabold text-base sm:text-lg uppercase tracking-wide rounded-sm brutal-btn mt-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              GENERATE MY {seasonYear} →
            </button>
          </form>

          <p className="font-mono text-[10px] text-neutral-500 mt-4 leading-relaxed">
            * Fetches public game archives directly in your browser and caches a ~10KB summary
            locally for 24h.
          </p>
        </div>
      </div>

      {/* Pre-Wrapped Grandmaster & Creator Legends */}
      <div className="pt-4">
        <div className="flex flex-wrap items-end justify-between gap-3 mb-5 border-b-2 border-neutral-800 pb-3">
          <div>
            <span className="font-mono text-xs font-bold uppercase tracking-widest text-blitzamber">
              INSTANT 0.1S PREVIEW
            </span>
            <h2 className="font-display font-extrabold text-2xl sm:text-3xl uppercase tracking-tight text-ivory mt-0.5">
              PRE-WRAPPED LEGENDS
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <span
              data-testid="legends-source-indicator"
              className={`px-2.5 py-1 border font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm ${
                liveCount > 0
                  ? 'bg-limeclock/15 border-limeclock text-limeclock'
                  : 'bg-neutral-900 border-blitzamber/60 text-blitzamber'
              }`}
            >
              {liveCount > 0
                ? `LIVE: ${liveCount}/${legendEntries.length} REFRESHED`
                : 'SAMPLE DATA (< 0.1S)'}
            </span>
            <span className="font-mono text-xs text-neutral-400 uppercase">
              TAP ANY LEGEND FOR STORY OR BENTO →
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {legendEntries.map((legend) => {
            const { stats } = legend;
            const sourceEntry = legendSources?.[legend.id];
            const isLive = sourceEntry?.source === 'live';
            const isThisRefreshing = refreshingLegendId === legend.id;
            const avatarSrc = stats.avatarUrl ?? `/avatars/${legend.id}.svg`;
            const handleParts = [
              stats.chessComHandle ? `@${stats.chessComHandle}` : '',
              stats.lichessHandle ? `@${stats.lichessHandle}` : '',
            ].filter(Boolean);

            return (
              <div
                key={legend.id}
                className="brutal-card-dark rounded-sm flex flex-col justify-between overflow-hidden"
              >
                <button
                  type="button"
                  data-testid={`legend-card-${legend.id}`}
                  onClick={() => {
                    sfx.playPieceSnap();
                    onSelectLegend(legend);
                  }}
                  className="text-left p-4 flex-1 flex flex-col justify-between gap-3 cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-limeclock"
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <div className="flex items-center gap-2">
                      <img
                        src={avatarSrc}
                        alt={stats.displayName}
                        width={40}
                        height={40}
                        className="w-10 h-10 rounded-sm border-2 border-ivory object-cover bg-pitch shrink-0"
                      />
                      <span className="px-1.5 py-0.5 bg-limeclock text-pitch font-display font-extrabold text-xs border border-ivory rounded-sm">
                        {stats.monogram}
                      </span>
                    </div>
                    <span
                      data-testid={`legend-source-badge-${legend.id}`}
                      className={`px-2 py-0.5 border font-mono text-[10px] font-bold uppercase rounded-sm text-right ${
                        isLive
                          ? 'bg-limeclock text-pitch border-pitch'
                          : 'bg-neutral-900 border-blitzamber/60 text-blitzamber'
                      }`}
                    >
                      {isLive ? 'LIVE • 2026' : 'SAMPLE • INSTANT DEMO'}
                    </span>
                  </div>

                  <div className="w-full">
                    <div className="font-display font-extrabold text-lg uppercase text-ivory group-hover:text-limeclock transition-colors">
                      {stats.displayName}
                    </div>
                    <div className="font-mono text-[11px] text-neutral-400 mt-0.5 truncate">
                      {handleParts.join(' • ')}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-neutral-800 flex items-center justify-between gap-2 w-full">
                    <span className="font-serif italic text-base text-limeclock truncate">
                      {stats.archetype.name}
                    </span>
                    <span className="font-mono text-[11px] text-neutral-300 font-bold shrink-0">
                      {stats.totalGames.toLocaleString('en-US')} GM
                    </span>
                  </div>
                </button>

                <div className="px-3 py-2.5 bg-neutral-950/90 border-t border-neutral-800 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    data-testid={`legend-bento-${legend.id}`}
                    onClick={() => {
                      sfx.playPieceSnap();
                      onSelectLegendBento?.(legend);
                    }}
                    className="px-2.5 py-1 bg-neutral-900 border border-neutral-700 hover:border-limeclock hover:text-limeclock text-ivory font-mono text-[10px] font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
                  >
                    Bento Card →
                  </button>
                  <button
                    type="button"
                    data-testid={`legend-refresh-${legend.id}`}
                    disabled={isAnyRefreshing}
                    onClick={() => {
                      sfx.playClockTick();
                      onRefreshLegend?.(legend.id);
                    }}
                    className="px-2.5 py-1 bg-neutral-900 border border-neutral-700 hover:border-blitzamber hover:text-blitzamber text-neutral-300 font-mono text-[10px] font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isThisRefreshing ? 'Refreshing…' : '↻ Refresh Live'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
