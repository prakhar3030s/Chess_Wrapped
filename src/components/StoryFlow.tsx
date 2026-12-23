import { useCallback, useEffect, useRef } from 'react';
import { DEFAULT_MAX_GAMES } from '../config/constants.js';
import type { ChessWrappedStats } from '../types/index.js';
import { sfx } from '../utils/sfx.js';
import { Slide1Identity } from './slides/Slide1Identity.js';
import { Slide2Distance } from './slides/Slide2Distance.js';
import { Slide3TimeControl } from './slides/Slide3TimeControl.js';
import { Slide4Openings } from './slides/Slide4Openings.js';
import { Slide5HighsLows } from './slides/Slide5HighsLows.js';
import { Slide6TiltDiagnosis } from './slides/Slide6TiltDiagnosis.js';
import { Slide7Archetype } from './slides/Slide7Archetype.js';

export interface StoryFlowProps {
  stats: ChessWrappedStats;
  currentSlide: number;
  onSlideChange: (slideIndex: number) => void;
  onComplete: () => void;
}

const TOTAL_SLIDES = 7;

function isDemoStats(stats: Pick<ChessWrappedStats, 'isLegend' | 'dataSource'>): boolean {
  return Boolean(stats.isLegend && stats.dataSource !== 'live');
}

export function StoryFlow({ stats, currentSlide, onSlideChange, onComplete }: StoryFlowProps) {
  const safeSlide = Math.max(0, Math.min(TOTAL_SLIDES - 1, currentSlide));
  const isDemo = isDemoStats(stats);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const justSwipedRef = useRef(false);
  const swipeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (swipeTimerRef.current !== null) {
        clearTimeout(swipeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (safeSlide === 5) {
      sfx.playLowTimeWarning();
    } else if (safeSlide === 6) {
      sfx.playRevealCadence();
    }
  }, [safeSlide]);

  const handleNext = useCallback(() => {
    sfx.playPieceSnap();
    if (safeSlide < TOTAL_SLIDES - 1) {
      onSlideChange(safeSlide + 1);
    } else {
      onComplete();
    }
  }, [onComplete, onSlideChange, safeSlide]);

  const handlePrev = useCallback(() => {
    sfx.playClockTick();
    if (safeSlide > 0) {
      onSlideChange(safeSlide - 1);
    }
  }, [onSlideChange, safeSlide]);

  const handleJump = useCallback(
    (index: number) => {
      sfx.playClockTick();
      onSlideChange(index);
    },
    [onSlideChange],
  );

  const handleSkipToCard = useCallback(() => {
    sfx.playPieceSnap();
    onComplete();
  }, [onComplete]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) {
        return;
      }

      const isTabFocused = Boolean(target?.closest('[role="tablist"]'));

      if (e.key === ' ') {
        if (target?.closest('button, a, [role="button"]')) {
          return;
        }
        e.preventDefault();
        handleNext();
      } else if (e.key === 'ArrowRight') {
        if (isTabFocused && safeSlide < TOTAL_SLIDES - 1) {
          tabRefs.current[safeSlide + 1]?.focus();
        }
        handleNext();
      } else if (e.key === 'ArrowLeft') {
        if (isTabFocused && safeSlide > 0) {
          tabRefs.current[safeSlide - 1]?.focus();
        }
        handlePrev();
      } else if (e.key === 'Home' && isTabFocused) {
        e.preventDefault();
        tabRefs.current[0]?.focus();
        handleJump(0);
      } else if (e.key === 'End' && isTabFocused) {
        e.preventDefault();
        tabRefs.current[TOTAL_SLIDES - 1]?.focus();
        handleJump(TOTAL_SLIDES - 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [handleJump, handleNext, handlePrev, safeSlide]);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const handleStageClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('button, a, input, select, textarea, [role="button"]')) {
        return;
      }
      if (justSwipedRef.current) {
        return;
      }

      const rect = stageEl.getBoundingClientRect();
      if (rect.width > 0 && (e.clientX - rect.left) / rect.width < 0.3) {
        handlePrev();
      } else {
        handleNext();
      }
    };

    stageEl.addEventListener('click', handleStageClick);
    return () => {
      stageEl.removeEventListener('click', handleStageClick);
    };
  }, [handleNext, handlePrev]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    const touch = e.changedTouches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = e.changedTouches[0];
    if (!start || !touch) return;

    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      justSwipedRef.current = true;
      if (swipeTimerRef.current !== null) {
        clearTimeout(swipeTimerRef.current);
      }
      swipeTimerRef.current = setTimeout(() => {
        justSwipedRef.current = false;
      }, 250);

      if (dx < -40) {
        handleNext();
      } else if (dx > 40) {
        handlePrev();
      }
    }
  };

  const renderSlide = () => {
    switch (safeSlide) {
      case 0:
        return <Slide1Identity stats={stats} />;
      case 1:
        return <Slide2Distance stats={stats} />;
      case 2:
        return <Slide3TimeControl stats={stats} />;
      case 3:
        return <Slide4Openings stats={stats} />;
      case 4:
        return <Slide5HighsLows stats={stats} />;
      case 5:
        return <Slide6TiltDiagnosis stats={stats} />;
      case 6:
        return <Slide7Archetype stats={stats} onUnveilBento={handleSkipToCard} />;
      default:
        return <Slide1Identity stats={stats} />;
    }
  };

  return (
    <section data-testid="story-flow" className="max-w-2xl mx-auto">
      {isDemo && (
        <div
          data-testid="story-demo-banner"
          className="mb-3 px-3 py-1.5 bg-blitzamber/15 border border-blitzamber/70 text-blitzamber font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm text-center"
        >
          DEMO SNAPSHOT • ILLUSTRATIVE DATA — REFRESH ON HOME FOR LIVE STATS
        </div>
      )}
      {stats.truncated && (
        <div
          data-testid="truncation-warning-banner"
          role="status"
          className="mb-3 px-3 py-2 bg-blitzamber/15 border-2 border-blitzamber text-blitzamber font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm text-center"
        >
          ARCHIVE CAPPED: SUMMARY COMPUTED FROM YOUR{' '}
          {(stats.truncationLimit ?? DEFAULT_MAX_GAMES).toLocaleString('en-US')} MOST RECENT{' '}
          {stats.year} GAMES
        </div>
      )}
      {/* Top Bar: 7-Segment Progress + Skip Button */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex-1 grid grid-cols-7 gap-1.5" role="tablist" aria-label="Story slides">
          {Array.from({ length: TOTAL_SLIDES }, (_, i) => {
            const isSelected = i === safeSlide;
            const isActiveOrVisited = i <= safeSlide;
            return (
              <button
                key={i}
                ref={(el) => {
                  tabRefs.current[i] = el;
                }}
                id={`story-slide-tab-${i}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`story-tabpanel-${i}`}
                aria-label={`Slide ${i + 1}`}
                tabIndex={isSelected ? 0 : -1}
                data-testid={`story-progress-${i}`}
                onClick={() => handleJump(i)}
                className={`h-2 rounded-sm transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-limeclock ${
                  isActiveOrVisited ? 'bg-limeclock' : 'bg-neutral-800 hover:bg-neutral-700'
                }`}
              />
            );
          })}
        </div>

        <button
          type="button"
          data-testid="skip-to-card-btn"
          onClick={handleSkipToCard}
          className="px-3 py-1.5 bg-neutral-900 border-2 border-ivory hover:bg-limeclock hover:text-pitch hover:border-pitch font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors whitespace-nowrap cursor-pointer"
        >
          Skip to Card →
        </button>
      </div>

      {/* Tappable & Swipeable Story Stage */}
      <div
        ref={stageRef}
        data-testid="story-stage"
        role="region"
        aria-label="Story slide viewer"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="group relative min-h-[520px] sm:min-h-[560px] bg-neutral-950 border-2 border-ivory shadow-[6px_6px_0px_#C8F92E] rounded-sm p-6 sm:p-8 flex flex-col justify-between overflow-hidden"
      >
        {/* Subtle Tap-Zone Edge Cues */}
        {safeSlide > 0 && (
          <div
            aria-hidden="true"
            data-testid="story-tap-cue-prev"
            className="pointer-events-none hidden sm:flex items-center justify-center absolute inset-y-12 left-1.5 w-5 rounded-sm font-mono text-xs text-neutral-400/50 group-hover:text-neutral-300/80 transition-colors"
          >
            ‹
          </div>
        )}
        <div
          aria-hidden="true"
          data-testid="story-tap-cue-next"
          className="pointer-events-none hidden sm:flex items-center justify-center absolute inset-y-12 right-1.5 w-5 rounded-sm font-mono text-xs text-neutral-400/50 group-hover:text-neutral-300/80 transition-colors"
        >
          ›
        </div>

        {/* Dynamic Slide Content */}
        <div
          role="tabpanel"
          id={`story-tabpanel-${safeSlide}`}
          aria-labelledby={`story-slide-tab-${safeSlide}`}
          tabIndex={0}
          className="flex-1 flex flex-col justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-limeclock rounded-sm"
        >
          {renderSlide()}
        </div>

        {/* Bottom Controls */}
        <div className="pt-6 mt-4 border-t-2 border-neutral-800 flex items-center justify-between gap-3">
          <button
            type="button"
            data-testid="story-prev-btn"
            onClick={handlePrev}
            disabled={safeSlide === 0}
            aria-hidden={safeSlide === 0}
            style={{ visibility: safeSlide === 0 ? 'hidden' : 'visible' }}
            className="px-4 py-2 bg-neutral-900 border-2 border-neutral-700 hover:border-ivory font-mono text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
          >
            ← Prev
          </button>

          <span
            data-testid="story-counter"
            className="font-mono text-xs text-neutral-400 uppercase tracking-widest"
          >
            SLIDE {safeSlide + 1} / {TOTAL_SLIDES}
          </span>

          <button
            type="button"
            data-testid="story-next-btn"
            onClick={handleNext}
            className="px-5 py-2 bg-limeclock text-pitch border-2 border-pitch font-mono text-xs font-bold uppercase tracking-wider rounded-sm shadow-[3px_3px_0px_#F4F1EA] hover:translate-x-[-1px] hover:translate-y-[-1px] transition-transform cursor-pointer"
          >
            {safeSlide === TOTAL_SLIDES - 1 ? 'UNVEIL BENTO CARD →' : 'NEXT →'}
          </button>
        </div>
      </div>
    </section>
  );
}
