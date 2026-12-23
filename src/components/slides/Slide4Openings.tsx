import { useMemo } from 'react';
import { getCanonicalOpeningMoves, replaySanToBoardState } from '../../engine/miniBoard.js';
import { MiniBoard } from '../MiniBoard.js';
import type { SlideProps } from './Slide1Identity.js';

const BAR_COLORS = [
  'bg-limeclock',
  'bg-cobalt',
  'bg-blitzamber',
  'bg-lavender',
  'bg-flagred',
] as const;

export function Slide4Openings({ stats }: SlideProps) {
  const topOpenings = stats.openings.slice(0, 5);
  const maxOpeningPct = Math.max(1, ...topOpenings.map((op) => Math.max(0, op.pct)));
  const signatureOpeningName = topOpenings[0]?.name;

  const signatureMoves = useMemo(() => {
    const primarySan = topOpenings[0]?.sanMoves;
    if (primarySan && primarySan.length > 0 && replaySanToBoardState(primarySan).pliesApplied > 0) {
      return primarySan;
    }

    const fallbackTop = stats.topSignatureOpeningMoves;
    if (
      fallbackTop &&
      fallbackTop.length > 0 &&
      replaySanToBoardState(fallbackTop).pliesApplied > 0
    ) {
      return fallbackTop;
    }

    return getCanonicalOpeningMoves(signatureOpeningName);
  }, [signatureOpeningName, stats.topSignatureOpeningMoves, topOpenings]);

  return (
    <div data-testid="slide-4" className="animate-slide-in space-y-5">
      <span className="font-mono text-xs font-bold uppercase tracking-widest text-limeclock">
        04 // OPENING DNA
      </span>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
        {/* Top 3-5 Openings Bars */}
        <div className="sm:col-span-7 space-y-2.5">
          {topOpenings.length > 0 ? (
            topOpenings.map((op, i) => (
              <div key={op.name} data-testid={`opening-row-${i}`}>
                <div className="flex justify-between font-mono text-xs mb-1 gap-2">
                  <span className="font-bold text-ivory truncate">
                    {i + 1}. {op.name}
                  </span>
                  <span className="text-limeclock shrink-0">
                    {op.pct}% ({op.winRate}% W)
                  </span>
                </div>
                <div className="w-full h-3 bg-neutral-900 border border-neutral-700 rounded-sm overflow-hidden">
                  <div
                    className={`h-full ${BAR_COLORS[i % BAR_COLORS.length]}`}
                    style={{
                      width: `${op.pct > 0 ? Math.min(100, Math.max(4, Math.round((op.pct / maxOpeningPct) * 100))) : 0}%`,
                    }}
                  />
                </div>
              </div>
            ))
          ) : (
            <div className="p-4 bg-neutral-900 border border-neutral-700 rounded-sm font-mono text-xs text-neutral-400">
              No classified opening repertoire data recorded for this season.
            </div>
          )}
        </div>

        {/* #1 Signature Opening Mini-Board */}
        <div className="sm:col-span-5 flex flex-col items-center">
          <MiniBoard
            sanMoves={signatureMoves}
            orientation="white"
            caption={signatureOpeningName ? `#1: ${signatureOpeningName}` : '#1 Signature Opening'}
            testId="slide4-miniboard"
          />
        </div>
      </div>

      {/* Most Lethal & Cursed Habit */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <div
          data-testid="most-lethal-card"
          className="p-4 bg-neutral-900 border-2 border-limeclock rounded-sm"
        >
          <div className="font-mono text-[10px] uppercase text-limeclock font-bold">
            MOST LETHAL WEAPON
          </div>
          {stats.mostLethal ? (
            <>
              <div className="font-serif italic text-2xl text-ivory mt-1">
                {stats.mostLethal.name}
              </div>
              <div className="font-mono text-xs text-neutral-300 mt-1">
                {stats.mostLethal.winRate}% win rate (
                {stats.mostLethal.games.toLocaleString('en-US')} games)
              </div>
            </>
          ) : (
            <div className="font-mono text-xs text-neutral-400 mt-2">
              Not enough qualified opening samples yet.
            </div>
          )}
        </div>

        <div
          data-testid="cursed-habit-card"
          className="p-4 bg-neutral-900 border-2 border-flagred rounded-sm"
        >
          <div className="font-mono text-[10px] uppercase text-flagred font-bold">
            THE CURSED HABIT
          </div>
          {stats.cursedHabit ? (
            <>
              <div className="font-serif italic text-2xl text-ivory mt-1">
                {stats.cursedHabit.name}
              </div>
              <div className="font-mono text-xs text-neutral-300 mt-1">
                Only {stats.cursedHabit.winRate}% W—yet you kept playing it.
              </div>
            </>
          ) : (
            <div className="font-mono text-xs text-neutral-400 mt-2">
              No recurring cursed opening detected.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
