import { useEffect, useState } from 'react';
import type { ChessWrappedStats } from '../../types/index.js';
import { FitText } from '../FitText.js';
import { CrownIcon } from '../Icons.js';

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

function getIdentityTitleSizeClass(name: string): string {
  const len = name.trim().length;
  if (len <= 8) return 'text-3xl sm:text-5xl';
  if (len <= 11) return 'text-2xl sm:text-4xl';
  if (len <= 15) return 'text-[clamp(1.05rem,4.6vw,2rem)]';
  if (len <= 20) return 'text-[clamp(0.95rem,3.6vw,1.6rem)]';
  return 'text-[clamp(0.85rem,2.9vw,1.3rem)]';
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
        <span className="text-neutral-400" aria-hidden="true">
          →
        </span>
        <CrownIcon className="w-4 h-4" />
      </div>

      <div className="flex justify-center" aria-hidden="true">
        <CrownIcon className="w-16 h-16 sm:w-20 sm:h-20 text-ivory" />
      </div>

      <div className="space-y-1">
        <div className="font-mono text-xs uppercase tracking-[0.25em] text-neutral-400">
          01 // YOUR {stats.year} IDENTITY
        </div>
        <FitText
          as="h2"
          className={`font-display font-extrabold ${getIdentityTitleSizeClass(stats.displayName)} leading-tight tracking-tight uppercase text-ivory`}
          align="center"
          minFontSizePx={14}
          maxFontSizePx={48}
          title={stats.displayName}
        >
          {stats.displayName}
        </FitText>
        <div className="flex justify-center flex-wrap gap-2 pt-2 font-mono text-xs">
          {stats.chessComHandle && (
            <span className="px-2.5 py-1 bg-limeclock text-pitch font-bold rounded-sm max-w-full break-all">
              CHESS.COM @{stats.chessComHandle}
            </span>
          )}
          {stats.lichessHandle && (
            <span className="px-2.5 py-1 bg-cobalt text-ivory font-bold rounded-sm max-w-full break-all">
              LICHESS @{stats.lichessHandle}
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 pt-4 max-w-md mx-auto">
        <div className="cq-tile p-3 sm:p-4 bg-neutral-900 border-2 border-neutral-700 rounded-sm overflow-hidden">
          <div className="font-mono text-[10px] uppercase text-neutral-400">TOTAL GAMES</div>
          <FitText
            testId="slide1-total-games"
            className="font-display font-extrabold cq-stat-md text-limeclock mt-1"
            align="center"
            minFontSizePx={14}
            maxFontSizePx={30}
          >
            {displayGames.toLocaleString('en-US')}
          </FitText>
          <div className="font-mono text-[10px] text-neutral-400 mt-1">
            {stats.winRate}% WIN RATE
          </div>
        </div>

        <div className="cq-tile p-3 sm:p-4 bg-neutral-900 border-2 border-neutral-700 rounded-sm overflow-hidden">
          <FitText
            className="font-mono text-[10px] uppercase text-neutral-400"
            align="center"
            minFontSizePx={7.5}
            maxFontSizePx={10}
          >
            PEAK {stats.peakFormat.toUpperCase()} • {peakPlatformLabel}
          </FitText>
          <FitText
            testId="slide1-peak-rating"
            className="font-display font-extrabold cq-stat-md text-lavender mt-1"
            align="center"
            minFontSizePx={14}
            maxFontSizePx={30}
          >
            {stats.peakRating > 0 ? stats.peakRating.toLocaleString('en-US') : 'UNRATED'}
          </FitText>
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
