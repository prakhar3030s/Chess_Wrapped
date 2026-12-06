import { useEffect, useState } from 'react';
import type { ChessWrappedStats } from '../../types/index.js';

export interface SlideProps {
  stats: ChessWrappedStats;
}

function shouldSkipCountAnimation(): boolean {
  if (typeof window === 'undefined') return true;
  if (typeof window.matchMedia !== 'function') return true;
  if (typeof requestAnimationFrame !== 'function') return true;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return true;
  }
}

export function Slide1Identity({ stats }: SlideProps) {
  const [displayGames, setDisplayGames] = useState<number>(() =>
    shouldSkipCountAnimation() ? stats.totalGames : 0,
  );

  useEffect(() => {
    if (shouldSkipCountAnimation() || stats.totalGames <= 0) {
      setDisplayGames(stats.totalGames);
      return;
    }

    const durationMs = 650;
    const startTime = performance.now();
    let frameId = 0;

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayGames(Math.round(stats.totalGames * eased));
      if (progress < 1) {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [stats.totalGames]);

  const peakPlatformLabel = stats.peakPlatform === 'lichess' ? 'LICHESS' : 'CHESS.COM';

  return (
    <div data-testid="slide-1" className="animate-slide-in space-y-6 text-center">
      <div className="inline-flex items-center gap-2 px-3 py-1 bg-neutral-900 border-2 border-limeclock font-mono text-sm font-bold text-limeclock">
        <span>1. e4</span>
        <span className="animate-blink" aria-hidden="true">
          _
        </span>
        <span className="text-neutral-500" aria-hidden="true">
          →
        </span>
        <span aria-hidden="true">♔</span>
      </div>

      <div className="text-6xl sm:text-7xl leading-none select-none" aria-hidden="true">
        ♔
      </div>

      <div className="space-y-1">
        <div className="font-mono text-xs uppercase tracking-[0.25em] text-neutral-400">
          01 // YOUR {stats.year} IDENTITY
        </div>
        <h2 className="font-display font-extrabold text-3xl sm:text-5xl uppercase text-ivory break-words">
          {stats.displayName}
        </h2>
        <div className="flex justify-center flex-wrap gap-2 pt-2 font-mono text-xs">
          {stats.chessComHandle && (
            <span className="px-2.5 py-1 bg-limeclock text-pitch font-bold rounded-sm">
              CHESS.COM @{stats.chessComHandle}
            </span>
          )}
          {stats.lichessHandle && (
            <span className="px-2.5 py-1 bg-cobalt text-ivory font-bold rounded-sm">
              LICHESS @{stats.lichessHandle}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 pt-4 max-w-md mx-auto">
        <div className="p-4 bg-neutral-900 border-2 border-neutral-700 rounded-sm">
          <div className="font-mono text-[10px] uppercase text-neutral-400">TOTAL GAMES</div>
          <div
            data-testid="slide1-total-games"
            className="font-display font-extrabold text-3xl text-limeclock mt-1"
          >
            {displayGames.toLocaleString()}
          </div>
          <div className="font-mono text-[10px] text-neutral-400 mt-1">
            {stats.winRate}% WIN RATE
          </div>
        </div>

        <div className="p-4 bg-neutral-900 border-2 border-neutral-700 rounded-sm">
          <div className="font-mono text-[10px] uppercase text-neutral-400">
            PEAK {stats.peakFormat.toUpperCase()} • {peakPlatformLabel}
          </div>
          <div
            data-testid="slide1-peak-rating"
            className="font-display font-extrabold text-3xl text-lavender mt-1"
          >
            {stats.peakRating > 0 ? stats.peakRating.toLocaleString() : 'UNRATED'}
          </div>
          <div className="font-mono text-[10px] text-neutral-400 mt-1">
            {stats.peakRating > 0
              ? `${stats.eloDelta >= 0 ? '+' : ''}${stats.eloDelta} ELO`
              : '0 PEAK'}
          </div>
        </div>
      </div>
    </div>
  );
}
