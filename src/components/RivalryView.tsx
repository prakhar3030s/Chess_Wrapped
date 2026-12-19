import { type FormEvent, useEffect, useRef, useState } from 'react';
import { triggerPngDownload } from '../export/bentoCanvasExporter.js';
import { exportRivalryPosterPng } from '../export/rivalryPosterExporter.js';
import { THEME_ORDER, THEMES } from '../themes/tokens.js';
import type {
  ChessWrappedStats,
  PreviewRatio,
  RivalryComparisonResult,
  ThemeId,
} from '../types/index.js';
import { sfx } from '../utils/sfx.js';
import { buildShareableRivalryUrl } from '../utils/urlParams.js';

export interface RivalryViewProps {
  p1ChessCom: string;
  p1Lichess: string;
  p2ChessCom: string;
  p2Lichess: string;
  year: 2025 | 2026;
  themeId: ThemeId;
  comparison: RivalryComparisonResult | null;
  errorMessage: string | null;
  isLoading: boolean;
  onP1ChessComChange: (value: string) => void;
  onP1LichessChange: (value: string) => void;
  onP2ChessComChange: (value: string) => void;
  onP2LichessChange: (value: string) => void;
  onYearChange: (year: 2025 | 2026) => void;
  onSelectTheme: (themeId: ThemeId) => void;
  onSwapPlayers: () => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onLoadDemo: (pair: 'hikaru-gotham' | 'magnus-hikaru') => void;
  onShowToast?: (message: string, tone?: 'lime' | 'red' | 'amber' | 'info') => void;
}

function formatMidnightRate(stats: ChessWrappedStats): { rate: string; gamesLabel: string } {
  if (stats.midnightGames <= 0 || stats.midnightWinRate === null) {
    return { rate: 'N/A', gamesLabel: '0 GM' };
  }
  return {
    rate: `${stats.midnightWinRate}% W`,
    gamesLabel: `${stats.midnightGames.toLocaleString('en-US')} GM`,
  };
}

function formatTopOpening(stats: ChessWrappedStats): string {
  const first = stats.openings[0];
  if (!first || !first.name.trim()) {
    return 'Unclassified';
  }
  return first.name;
}

export function RivalryView({
  p1ChessCom,
  p1Lichess,
  p2ChessCom,
  p2Lichess,
  year,
  themeId,
  comparison,
  errorMessage,
  isLoading,
  onP1ChessComChange,
  onP1LichessChange,
  onP2ChessComChange,
  onP2LichessChange,
  onYearChange,
  onSelectTheme,
  onSwapPlayers,
  onSubmit,
  onLoadDemo,
  onShowToast,
}: RivalryViewProps) {
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [inlineStatus, setInlineStatus] = useState<{
    text: string;
    tone: 'lime' | 'red' | 'amber';
  } | null>(null);
  const exportingRef = useRef<boolean>(false);
  const unmountedRef = useRef<boolean>(false);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  const notify = (message: string, tone: 'lime' | 'red' | 'amber') => {
    if (onShowToast) {
      onShowToast(message, tone);
    } else if (!unmountedRef.current) {
      setInlineStatus({ text: message, tone });
    }
  };

  const handleExportPoster = async (ratio: PreviewRatio) => {
    if (!comparison || exportingRef.current || isExporting) return;
    exportingRef.current = true;
    setIsExporting(true);

    try {
      const shareUrl = buildShareableRivalryUrl({
        p1cc: comparison.p1.chessComHandle || p1ChessCom,
        p1li: comparison.p1.lichessHandle || p1Lichess,
        p2cc: comparison.p2.chessComHandle || p2ChessCom,
        p2li: comparison.p2.lichessHandle || p2Lichess,
        y: comparison.year,
        theme: themeId,
      });

      const result = await exportRivalryPosterPng({
        comparison,
        themeId,
        ratio,
        shareUrl,
      });

      triggerPngDownload(result.blob, result.filename);
      sfx.playWinChime();
      notify(
        ratio === '1:1'
          ? 'Exported 1:1 Fight Poster (1080×1080)'
          : 'Exported 9:16 Fight Poster (1080×1920)',
        'lime',
      );
    } catch (err) {
      const message =
        err instanceof Error && err.message
          ? err.message
          : `Failed to export ${ratio} Fight Poster. Please try again.`;
      notify(message, 'red');
    } finally {
      exportingRef.current = false;
      if (!unmountedRef.current) {
        setIsExporting(false);
      }
    }
  };

  const dailyGames = comparison
    ? comparison.h2h.bySpeed.daily.p1Wins +
      comparison.h2h.bySpeed.daily.draws +
      comparison.h2h.bySpeed.daily.p2Wins
    : 0;

  return (
    <section data-testid="rivalry-view" className="space-y-8 animate-slide-in">
      <div className="space-y-2">
        <span className="font-mono text-xs font-bold uppercase tracking-widest text-flagred">
          HEAD-TO-HEAD &amp; STYLE BLEND
        </span>
        <h1 className="font-display font-extrabold text-3xl sm:text-5xl uppercase tracking-tight text-ivory">
          2-PLAYER <span className="text-limeclock">RIVALRY MODE</span>
        </h1>
        <p className="text-neutral-400 text-sm sm:text-base max-w-2xl">
          Paste any two handles—even cross-platform (Chess.com vs. Lichess). We auto-detect direct{' '}
          {year} head-to-head games and settle who tilts harder after midnight.
        </p>
      </div>

      {/* Quick Demo Buttons */}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          data-testid="rivalry-demo-hikaru-gotham"
          onClick={() => {
            sfx.playPieceSnap();
            onLoadDemo('hikaru-gotham');
          }}
          className="px-4 py-2 bg-neutral-900 border-2 border-limeclock text-limeclock hover:bg-limeclock hover:text-pitch font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
        >
          ⚡ Load Epic Rivalry: Hikaru vs GothamChess
        </button>
        <button
          type="button"
          data-testid="rivalry-demo-magnus-hikaru"
          onClick={() => {
            sfx.playPieceSnap();
            onLoadDemo('magnus-hikaru');
          }}
          className="px-4 py-2 bg-neutral-900 border-2 border-blitzamber text-blitzamber hover:bg-blitzamber hover:text-pitch font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
        >
          👑 Load Titans: Magnus vs Hikaru
        </button>
      </div>

      {/* Split Corner A vs Corner B Form */}
      <form
        data-testid="rivalry-form"
        onSubmit={onSubmit}
        className="grid grid-cols-1 md:grid-cols-2 gap-6"
      >
        {/* Corner A (Lime) */}
        <div className="bg-neutral-950 border-2 border-limeclock p-5 rounded-sm shadow-[4px_4px_0px_#C8F92E] space-y-3">
          <div className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
            PLAYER 1 (CORNER A)
          </div>
          <div>
            <label
              htmlFor="riv-p1-chesscom"
              className="block font-mono text-[11px] uppercase text-neutral-400 mb-1"
            >
              Chess.com Handle
            </label>
            <input
              id="riv-p1-chesscom"
              data-testid="riv-p1-chesscom"
              type="text"
              value={p1ChessCom}
              onChange={(e) => onP1ChessComChange(e.target.value)}
              placeholder="e.g. Hikaru"
              autoComplete="off"
              className="w-full px-3 py-2.5 bg-neutral-900 border-2 border-neutral-700 focus:border-limeclock focus:outline-none font-mono text-sm text-ivory placeholder-neutral-500 rounded-sm"
            />
          </div>
          <div>
            <label
              htmlFor="riv-p1-lichess"
              className="block font-mono text-[11px] uppercase text-neutral-400 mb-1"
            >
              Lichess Handle (Optional)
            </label>
            <input
              id="riv-p1-lichess"
              data-testid="riv-p1-lichess"
              type="text"
              value={p1Lichess}
              onChange={(e) => onP1LichessChange(e.target.value)}
              placeholder="e.g. GMHikaru"
              autoComplete="off"
              className="w-full px-3 py-2.5 bg-neutral-900 border-2 border-neutral-700 focus:border-limeclock focus:outline-none font-mono text-sm text-ivory placeholder-neutral-500 rounded-sm"
            />
          </div>
        </div>

        {/* Corner B (Flag Red) */}
        <div className="bg-neutral-950 border-2 border-flagred p-5 rounded-sm shadow-[4px_4px_0px_#FF3B30] space-y-3">
          <div className="font-mono text-xs font-bold uppercase tracking-widest text-flagred">
            PLAYER 2 (CORNER B)
          </div>
          <div>
            <label
              htmlFor="riv-p2-chesscom"
              className="block font-mono text-[11px] uppercase text-neutral-400 mb-1"
            >
              Chess.com Handle
            </label>
            <input
              id="riv-p2-chesscom"
              data-testid="riv-p2-chesscom"
              type="text"
              value={p2ChessCom}
              onChange={(e) => onP2ChessComChange(e.target.value)}
              placeholder="e.g. GothamChess"
              autoComplete="off"
              className="w-full px-3 py-2.5 bg-neutral-900 border-2 border-neutral-700 focus:border-flagred focus:outline-none font-mono text-sm text-ivory placeholder-neutral-500 rounded-sm"
            />
          </div>
          <div>
            <label
              htmlFor="riv-p2-lichess"
              className="block font-mono text-[11px] uppercase text-neutral-400 mb-1"
            >
              Lichess Handle (Optional)
            </label>
            <input
              id="riv-p2-lichess"
              data-testid="riv-p2-lichess"
              type="text"
              value={p2Lichess}
              onChange={(e) => onP2LichessChange(e.target.value)}
              placeholder="e.g. DrNykterstein"
              autoComplete="off"
              className="w-full px-3 py-2.5 bg-neutral-900 border-2 border-neutral-700 focus:border-flagred focus:outline-none font-mono text-sm text-ivory placeholder-neutral-500 rounded-sm"
            />
          </div>
        </div>

        {errorMessage && (
          <div
            data-testid="rivalry-error"
            role="alert"
            className="md:col-span-2 px-4 py-3 bg-flagred/15 border-2 border-flagred text-ivory font-mono text-xs font-bold rounded-sm"
          >
            {errorMessage}
          </div>
        )}

        <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label
              htmlFor="riv-select-year"
              className="font-mono text-xs uppercase text-neutral-400"
            >
              Year:
            </label>
            <select
              id="riv-select-year"
              data-testid="riv-select-year"
              value={String(year)}
              onChange={(e) => onYearChange(e.target.value === '2025' ? 2025 : 2026)}
              className="px-3 py-2 bg-neutral-900 border-2 border-neutral-700 focus:border-limeclock focus:outline-none font-mono text-sm text-ivory rounded-sm"
            >
              <option value="2026">2026</option>
              <option value="2025">2025</option>
            </select>

            <button
              type="button"
              data-testid="riv-swap-btn"
              onClick={() => {
                sfx.playClockTick();
                onSwapPlayers();
              }}
              className="px-3 py-2 bg-neutral-900 border-2 border-neutral-700 hover:border-ivory text-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
            >
              ⇄ Swap Corners
            </button>
          </div>

          <button
            type="submit"
            data-testid="riv-submit-btn"
            disabled={isLoading}
            className="px-6 py-3.5 bg-limeclock text-pitch font-display font-extrabold text-base uppercase tracking-wide rounded-sm brutal-btn cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            RUN RIVALRY SHOWDOWN ⚔
          </button>
        </div>
      </form>

      {/* Rivalry Results Stage */}
      {comparison && (
        <div data-testid="rivalry-results" className="space-y-6 pt-2">
          {/* 1. Direct Head-to-Head Banner + Format Split */}
          <div
            data-testid="rivalry-h2h-banner"
            className="p-6 bg-neutral-950 border-2 border-ivory shadow-[6px_6px_0px_#C8F92E] rounded-sm space-y-5"
          >
            <div className="text-center space-y-2">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <span className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                  {comparison.h2h.totalGames > 0
                    ? `DIRECT ${comparison.year} HEAD-TO-HEAD DETECTED`
                    : `0 DIRECT MATCHES IN ${comparison.year} — VIRTUAL SHOWDOWN`}
                </span>
                {!comparison.hasSharedPlatform && (
                  <span className="px-2 py-0.5 bg-cobalt/25 border border-cobalt text-ivory font-mono text-[10px] font-bold uppercase rounded-sm">
                    CROSS-PLATFORM MATCHUP
                  </span>
                )}
              </div>

              <div className="font-display font-extrabold text-2xl sm:text-4xl uppercase flex flex-wrap items-center justify-center gap-4">
                <span className="text-limeclock">{comparison.p1.displayName}</span>
                <span className="px-4 py-1 bg-neutral-900 border-2 border-neutral-700 text-ivory text-2xl sm:text-3xl rounded-sm">
                  {comparison.h2h.totalGames > 0
                    ? `${comparison.h2h.p1Wins} – ${comparison.h2h.draws} – ${comparison.h2h.p2Wins}`
                    : 'VS'}
                </span>
                <span className="text-flagred">{comparison.p2.displayName}</span>
              </div>
            </div>

            {/* Format-by-Format H2H Split */}
            <div
              data-testid="rivalry-format-split"
              className="space-y-2 pt-2 border-t border-neutral-800"
            >
              <div className="grid grid-cols-3 gap-3">
                {(['bullet', 'blitz', 'rapid'] as const).map((speed) => {
                  const bucket = comparison.h2h.bySpeed[speed];
                  return (
                    <div
                      key={speed}
                      className="p-3 bg-neutral-900 border border-neutral-800 rounded-sm text-center"
                    >
                      <div className="font-mono text-[10px] font-bold uppercase tracking-widest text-neutral-400">
                        {speed}
                      </div>
                      <div className="font-mono text-sm sm:text-base font-bold text-ivory mt-1">
                        {bucket.p1Wins} – {bucket.draws} – {bucket.p2Wins}
                      </div>
                    </div>
                  );
                })}
              </div>

              {dailyGames > 0 && (
                <div className="flex justify-center">
                  <span className="px-3 py-1 bg-neutral-900 border border-neutral-700 font-mono text-[11px] font-bold uppercase text-neutral-300 rounded-sm">
                    Daily: {comparison.h2h.bySpeed.daily.p1Wins} –{' '}
                    {comparison.h2h.bySpeed.daily.draws} – {comparison.h2h.bySpeed.daily.p2Wins}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* 2. Chess Compatibility & Chaos Score + Mutual Opponents */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div
              data-testid="rivalry-compatibility-card"
              className="p-5 bg-neutral-950 border-2 border-neutral-800 rounded-sm space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
                    CHESS COMPATIBILITY &amp; CHAOS
                  </div>
                  <div className="font-serif italic text-2xl text-ivory mt-1">
                    {comparison.compatibility.label}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div
                      data-testid="rivalry-compatibility-score"
                      className="font-display font-extrabold text-2xl text-limeclock leading-none"
                    >
                      {comparison.compatibility.score}%
                    </div>
                    <div className="font-mono text-[10px] text-neutral-400 uppercase mt-1">
                      COMPAT
                    </div>
                  </div>
                  <div className="text-right pl-3 border-l border-neutral-800">
                    <div
                      data-testid="rivalry-chaos-score"
                      className="font-display font-extrabold text-2xl text-flagred leading-none"
                    >
                      {comparison.compatibility.chaosScore}%
                    </div>
                    <div className="font-mono text-[10px] text-neutral-400 uppercase mt-1">
                      CHAOS
                    </div>
                  </div>
                </div>
              </div>

              <p className="font-sans text-xs sm:text-sm text-neutral-300">
                {comparison.compatibility.summary}
              </p>

              <div className="space-y-2.5 pt-1">
                {[
                  {
                    label: 'Time Control',
                    value: comparison.compatibility.breakdown.timeControlOverlap,
                    barClass: 'bg-limeclock',
                  },
                  {
                    label: 'Move Length',
                    value: comparison.compatibility.breakdown.moveLengthScore,
                    barClass: 'bg-cobalt',
                  },
                  {
                    label: 'Opening Overlap',
                    value: comparison.compatibility.breakdown.openingOverlap,
                    barClass: 'bg-blitzamber',
                  },
                  {
                    label: 'Late-Night',
                    value: comparison.compatibility.breakdown.lateNightScore,
                    barClass: 'bg-flagred',
                  },
                ].map((bar) => (
                  <div key={bar.label} className="space-y-1">
                    <div className="flex items-center justify-between font-mono text-[11px] uppercase">
                      <span className="text-neutral-400">{bar.label}</span>
                      <span className="text-ivory font-bold">{bar.value}%</span>
                    </div>
                    <div className="w-full h-2 bg-neutral-900 border border-neutral-800 rounded-sm overflow-hidden">
                      <div
                        className={`h-full ${bar.barClass}`}
                        style={{ width: `${bar.value}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Mutual Victims / Common Opponents */}
            <div
              data-testid="rivalry-mutual-opponents"
              className="p-5 bg-neutral-950 border-2 border-neutral-800 rounded-sm space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-mono text-xs font-bold uppercase tracking-widest text-blitzamber">
                    MUTUAL VICTIMS &amp; COMMON FOES
                  </div>
                  <div className="font-mono text-[11px] text-neutral-400 mt-0.5">
                    Shared opponents faced on the same platform in {comparison.year}
                  </div>
                </div>
                <span className="px-2.5 py-1 bg-blitzamber text-pitch font-mono text-xs font-bold uppercase rounded-sm">
                  {comparison.mutualVictims.length} MUTUAL VICTIMS
                </span>
              </div>

              {comparison.mutualOpponents.length > 0 ? (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {comparison.mutualOpponents.slice(0, 10).map((m) => {
                    const isMutualVictim =
                      m.p1Record.wins > m.p1Record.losses && m.p2Record.wins > m.p2Record.losses;
                    return (
                      <div
                        key={`${m.platform}:${m.oppLower}`}
                        className="p-2.5 bg-neutral-900 border border-neutral-800 rounded-sm flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-xs font-bold text-ivory truncate">
                            @{m.oppName}
                          </span>
                          <span className="px-1.5 py-0.5 bg-neutral-800 border border-neutral-700 font-mono text-[9px] uppercase text-neutral-300 rounded-sm">
                            {m.platform}
                          </span>
                          {isMutualVictim && (
                            <span className="px-1.5 py-0.5 bg-limeclock/15 border border-limeclock text-limeclock font-mono text-[9px] font-bold uppercase rounded-sm">
                              VICTIM
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] flex items-center gap-3">
                          <span className="text-limeclock">
                            {comparison.p1.monogram}: {m.p1Record.wins}W-{m.p1Record.draws}D-
                            {m.p1Record.losses}L
                          </span>
                          <span className="text-flagred">
                            {comparison.p2.monogram}: {m.p2Record.wins}W-{m.p2Record.draws}D-
                            {m.p2Record.losses}L
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 bg-neutral-900 border border-neutral-800 rounded-sm font-mono text-xs text-neutral-400">
                  No common opponents detected on a shared platform in {comparison.year}.
                </div>
              )}
            </div>
          </div>

          {/* 3. 5 Brutalist Comparison Cards */}
          <div
            data-testid="rivalry-comparison-grid"
            className="grid grid-cols-1 md:grid-cols-2 gap-4"
          >
            {/* Card 1: Volume & Peak ELO */}
            <div
              data-testid="rivalry-card-volume-elo"
              className="p-5 bg-neutral-950 border-2 border-neutral-800 rounded-sm space-y-3"
            >
              <div className="font-mono text-xs font-bold uppercase text-neutral-400">
                VOLUME &amp; PEAK ELO
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-neutral-900 border-l-4 border-limeclock">
                  <div className="font-mono text-[11px] text-limeclock font-bold truncate">
                    {comparison.p1.displayName}
                  </div>
                  <div className="font-display font-extrabold text-2xl text-ivory mt-1">
                    {comparison.p1.peakRating > 0
                      ? comparison.p1.peakRating.toLocaleString('en-US')
                      : 'UNRATED'}
                  </div>
                  <div className="font-mono text-xs text-neutral-400">
                    {comparison.p1.totalGames.toLocaleString('en-US')} games
                  </div>
                </div>
                <div className="p-3 bg-neutral-900 border-l-4 border-flagred">
                  <div className="font-mono text-[11px] text-flagred font-bold truncate">
                    {comparison.p2.displayName}
                  </div>
                  <div className="font-display font-extrabold text-2xl text-ivory mt-1">
                    {comparison.p2.peakRating > 0
                      ? comparison.p2.peakRating.toLocaleString('en-US')
                      : 'UNRATED'}
                  </div>
                  <div className="font-mono text-xs text-neutral-400">
                    {comparison.p2.totalGames.toLocaleString('en-US')} games
                  </div>
                </div>
              </div>
              <div className="font-mono text-[11px] text-neutral-300">
                {comparison.eloLeader === 'tie'
                  ? 'Peak ELO deadlocked.'
                  : `${
                      comparison.eloLeader === 'p1'
                        ? comparison.p1.displayName
                        : comparison.p2.displayName
                    } leads by +${comparison.eloDiff} Peak ELO.`}
              </div>
            </div>

            {/* Card 2: Who Tilts Harder After Midnight? */}
            {(() => {
              const p1Midnight = formatMidnightRate(comparison.p1);
              const p2Midnight = formatMidnightRate(comparison.p2);
              return (
                <div
                  data-testid="rivalry-card-midnight-tilt"
                  className="p-5 bg-neutral-950 border-2 border-neutral-800 rounded-sm space-y-3"
                >
                  <div className="font-mono text-xs font-bold uppercase text-flagred">
                    WHO TILTS HARDER AFTER MIDNIGHT?
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="p-3 bg-neutral-900 border-l-4 border-limeclock">
                      <div className="font-mono text-[11px] text-limeclock font-bold truncate">
                        {comparison.p1.displayName}
                      </div>
                      <div className="font-display font-extrabold text-2xl text-ivory mt-1">
                        {p1Midnight.rate}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-400">
                        {p1Midnight.gamesLabel} • Worst: {comparison.p1.worstTilt.losses}L in{' '}
                        {comparison.p1.worstTilt.minutes}m
                      </div>
                    </div>
                    <div className="p-3 bg-neutral-900 border-l-4 border-flagred">
                      <div className="font-mono text-[11px] text-flagred font-bold truncate">
                        {comparison.p2.displayName}
                      </div>
                      <div className="font-display font-extrabold text-2xl text-ivory mt-1">
                        {p2Midnight.rate}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-400">
                        {p2Midnight.gamesLabel} • Worst: {comparison.p2.worstTilt.losses}L in{' '}
                        {comparison.p2.worstTilt.minutes}m
                      </div>
                    </div>
                  </div>
                  <div className="font-mono text-[11px] text-neutral-300">
                    {comparison.tiltLoser === 'none' ? (
                      <span>Verdict: 0 midnight tilt damage recorded.</span>
                    ) : comparison.tiltLoser === 'tie' ? (
                      <span>Verdict: Both share equal midnight tilt scars.</span>
                    ) : (
                      <span>
                        Verdict:{' '}
                        <strong className="text-flagred">
                          {comparison.tiltLoser === 'p1'
                            ? comparison.p1.displayName
                            : comparison.p2.displayName}
                        </strong>{' '}
                        needs a bedtime alarm.
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Card 3: Who Flags More Opponents? */}
            <div
              data-testid="rivalry-card-flag-kings"
              className="p-5 bg-neutral-950 border-2 border-neutral-800 rounded-sm space-y-3"
            >
              <div className="font-mono text-xs font-bold uppercase text-blitzamber">
                WHO FLAGS MORE OPPONENTS?
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 bg-neutral-900 border-l-4 border-limeclock">
                  <div className="font-mono text-[11px] text-limeclock font-bold truncate">
                    {comparison.p1.displayName}
                  </div>
                  <div className="font-display font-extrabold text-2xl text-ivory mt-1">
                    {comparison.p1.flagWins.toLocaleString('en-US')} Flags
                  </div>
                  <div className="font-mono text-xs text-neutral-400">
                    {comparison.p1.flagPct}% of wins
                  </div>
                </div>
                <div className="p-3 bg-neutral-900 border-l-4 border-flagred">
                  <div className="font-mono text-[11px] text-flagred font-bold truncate">
                    {comparison.p2.displayName}
                  </div>
                  <div className="font-display font-extrabold text-2xl text-ivory mt-1">
                    {comparison.p2.flagWins.toLocaleString('en-US')} Flags
                  </div>
                  <div className="font-mono text-xs text-neutral-400">
                    {comparison.p2.flagPct}% of wins
                  </div>
                </div>
              </div>
              <div className="font-mono text-[11px] text-neutral-300">
                {comparison.flagKing === 'tie'
                  ? 'Flag honors tied.'
                  : `Flag King: ${
                      comparison.flagKing === 'p1'
                        ? comparison.p1.displayName
                        : comparison.p2.displayName
                    }`}
              </div>
            </div>

            {/* Card 4: Opening Clash */}
            <div
              data-testid="rivalry-card-opening-clash"
              className="p-5 bg-neutral-950 border-2 border-neutral-800 rounded-sm space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-bold uppercase text-cobalt">
                  OPENING CLASH
                </span>
                <span className="font-mono text-[10px] uppercase text-neutral-400">
                  {comparison.compatibility.sharedOpenings.length > 0
                    ? `SHARED: ${comparison.compatibility.sharedOpenings[0]}`
                    : 'NO SHARED TOP OPENING'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 bg-neutral-900 p-4 rounded-sm border border-neutral-800">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[10px] text-limeclock uppercase truncate">
                    {comparison.p1.displayName}&apos;S #1
                  </div>
                  <div className="font-serif italic text-xl sm:text-2xl text-ivory truncate">
                    {formatTopOpening(comparison.p1)}
                  </div>
                </div>
                <span className="font-mono text-xs font-bold text-neutral-500 shrink-0">VS</span>
                <div className="min-w-0 flex-1 text-right">
                  <div className="font-mono text-[10px] text-flagred uppercase truncate">
                    {comparison.p2.displayName}&apos;S #1
                  </div>
                  <div className="font-serif italic text-xl sm:text-2xl text-ivory truncate">
                    {formatTopOpening(comparison.p2)}
                  </div>
                </div>
              </div>
            </div>

            {/* Card 5: Official Rivalry Verdict (spans full 2 cols on md+) */}
            <div
              data-testid="rivalry-card-verdict"
              className="md:col-span-2 p-6 bg-limeclock text-pitch border-2 border-ivory shadow-[6px_6px_0px_#F4F1EA] rounded-sm"
            >
              <div className="font-mono text-xs font-bold uppercase tracking-widest mb-1">
                OFFICIAL RIVALRY VERDICT
              </div>
              <p className="font-display font-bold text-lg sm:text-xl leading-snug">
                {comparison.verdict}
              </p>
            </div>
          </div>

          {/* 4. Fight Poster Export Controls */}
          <div className="bg-neutral-950 border-2 border-neutral-800 p-5 rounded-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                className="flex flex-wrap items-center gap-2"
                role="group"
                aria-label="Fight poster theme"
              >
                <span className="font-mono text-[11px] text-neutral-400 uppercase tracking-wider mr-1">
                  POSTER THEME:
                </span>
                {THEME_ORDER.map((id) => {
                  const preset = THEMES[id];
                  const isSelected = id === themeId;
                  return (
                    <button
                      key={id}
                      type="button"
                      data-testid={`rivalry-theme-btn-${id}`}
                      aria-pressed={isSelected}
                      onClick={() => {
                        sfx.playClockTick();
                        onSelectTheme(id);
                      }}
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

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  data-testid="rivalry-export-1-1-btn"
                  disabled={isExporting}
                  onClick={() => void handleExportPoster('1:1')}
                  className="px-4 py-2.5 bg-limeclock text-pitch font-mono text-xs font-bold uppercase tracking-wider rounded-sm brutal-btn cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isExporting ? 'Exporting…' : '⬇ Download 1:1 Fight Poster (1080×1080)'}
                </button>
                <button
                  type="button"
                  data-testid="rivalry-export-9-16-btn"
                  disabled={isExporting}
                  onClick={() => void handleExportPoster('9:16')}
                  className="px-4 py-2.5 bg-cobalt text-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm brutal-btn cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isExporting ? 'Exporting…' : '⬇ Download 9:16 Fight Poster (1080×1920)'}
                </button>
              </div>
            </div>

            {inlineStatus && (
              <div
                role="status"
                data-testid="rivalry-inline-status"
                className="px-3 py-2 bg-neutral-900 border border-neutral-700 font-mono text-xs font-bold text-limeclock rounded-sm"
              >
                {inlineStatus.text}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
