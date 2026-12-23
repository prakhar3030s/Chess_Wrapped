import type { TimeClass } from '../../types/index.js';
import { FitText } from '../FitText.js';
import { CrownIcon } from '../Icons.js';
import type { SlideProps } from './Slide1Identity.js';

const SPEED_META: ReadonlyArray<{
  key: TimeClass;
  label: string;
  barClass: string;
  borderClass: string;
  textClass: string;
}> = [
  {
    key: 'bullet',
    label: 'BULLET',
    barClass: 'bg-flagred text-pitch',
    borderClass: 'border-flagred',
    textClass: 'text-flagred',
  },
  {
    key: 'blitz',
    label: 'BLITZ',
    barClass: 'bg-blitzamber text-pitch',
    borderClass: 'border-blitzamber',
    textClass: 'text-blitzamber',
  },
  {
    key: 'rapid',
    label: 'RAPID',
    barClass: 'bg-limeclock text-pitch',
    borderClass: 'border-limeclock',
    textClass: 'text-limeclock',
  },
  {
    key: 'daily',
    label: 'DAILY',
    barClass: 'bg-cobalt text-ivory',
    borderClass: 'border-indigo-400',
    textClass: 'text-indigo-400',
  },
];

export function Slide3TimeControl({ stats }: SlideProps) {
  const { timeSplit, whiteStats, blackStats } = stats;
  const totalSplit =
    Math.max(0, timeSplit.bullet) +
    Math.max(0, timeSplit.blitz) +
    Math.max(0, timeSplit.rapid) +
    Math.max(0, timeSplit.daily);

  return (
    <div data-testid="slide-3" className="animate-slide-in space-y-6">
      <span className="font-mono text-xs font-bold uppercase tracking-widest text-indigo-400">
        03 // TIME CONTROL &amp; LIFE CLOCK
      </span>

      <div className="flex items-baseline gap-3 flex-wrap min-w-0">
        <div className="min-w-0 max-w-full">
          <FitText
            as="span"
            testId="slide3-hours"
            className="font-display font-extrabold text-5xl sm:text-7xl text-ivory leading-none"
            minFontSizePx={24}
            maxFontSizePx={72}
          >
            {stats.hoursPlayed.toLocaleString('en-US')}
          </FitText>
        </div>
        <span className="font-mono text-sm sm:text-lg uppercase text-limeclock font-bold">
          EST. HOURS ON THE BOARD
        </span>
      </div>

      {/* Normalized Segmented Bar */}
      <div
        data-testid="time-split-bar"
        className="w-full h-10 flex border-2 border-ivory rounded-sm overflow-hidden bg-neutral-900"
      >
        {totalSplit > 0 ? (
          SPEED_META.map(({ key, barClass }) => {
            const pct = Math.max(0, timeSplit[key]);
            if (pct <= 0) return null;
            const normalizedPct = (pct / totalSplit) * 100;
            return (
              <div
                key={key}
                data-testid={`time-segment-${key}`}
                style={{ width: `${normalizedPct}%` }}
                className={`${barClass} flex items-center justify-center font-mono text-xs font-bold transition-all`}
              >
                {pct > 10 ? `${pct}%` : ''}
              </div>
            );
          })
        ) : (
          <div className="w-full flex items-center justify-center font-mono text-xs text-neutral-400 uppercase">
            No time-control data
          </div>
        )}
      </div>

      {/* 4-Tile Speed Breakdown */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono text-xs">
        {SPEED_META.map(({ key, label, borderClass, textClass }) => (
          <div key={key} className={`p-3 bg-neutral-900 border ${borderClass} rounded-sm`}>
            <span className={`${textClass} font-bold block`}>{label}</span>
            <span className="text-ivory font-bold text-base mt-0.5 block">{timeSplit[key]}%</span>
          </div>
        ))}
      </div>

      {/* White vs Black Split Pill */}
      <div
        data-testid="color-split-pill"
        className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 font-mono text-xs"
      >
        <div
          data-testid="white-split-card"
          className="cq-tile p-3.5 bg-ivory text-pitch border-2 border-ivory rounded-sm flex items-center justify-between gap-2 overflow-hidden"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase opacity-75 inline-flex items-center gap-1">
              <CrownIcon className="w-3 h-3 shrink-0" />
              <span>WHITE PIECES</span>
            </div>
            <FitText
              className="font-display font-extrabold text-xl mt-0.5"
              minFontSizePx={13}
              maxFontSizePx={20}
            >
              {whiteStats.games > 0 ? `${whiteStats.winRate}% W` : '—'}
            </FitText>
          </div>
          <div className="text-right text-[11px] font-bold shrink-0">
            {whiteStats.games.toLocaleString('en-US')} GAMES
          </div>
        </div>

        <div
          data-testid="black-split-card"
          className="cq-tile p-3.5 bg-neutral-900 text-ivory border-2 border-neutral-600 rounded-sm flex items-center justify-between gap-2 overflow-hidden"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase text-neutral-400 inline-flex items-center gap-1">
              <CrownIcon className="w-3 h-3 shrink-0" />
              <span>BLACK PIECES</span>
            </div>
            <FitText
              className="font-display font-extrabold text-xl text-limeclock mt-0.5"
              minFontSizePx={13}
              maxFontSizePx={20}
            >
              {blackStats.games > 0 ? `${blackStats.winRate}% W` : '—'}
            </FitText>
          </div>
          <div className="text-right text-[11px] font-bold text-neutral-300 shrink-0">
            {blackStats.games.toLocaleString('en-US')} GAMES
          </div>
        </div>
      </div>
    </div>
  );
}
