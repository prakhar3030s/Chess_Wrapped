import type { TimeClass } from '../../types/index.js';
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
    borderClass: 'border-cobalt',
    textClass: 'text-cobalt',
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
      <span className="font-mono text-xs font-bold uppercase tracking-widest text-cobalt">
        03 // TIME CONTROL &amp; LIFE CLOCK
      </span>

      <div className="flex items-baseline gap-3 flex-wrap">
        <span
          data-testid="slide3-hours"
          className="font-display font-extrabold text-5xl sm:text-7xl text-ivory leading-none"
        >
          {stats.hoursPlayed.toLocaleString()}
        </span>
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
      <div data-testid="color-split-pill" className="grid grid-cols-2 gap-3 pt-1 font-mono text-xs">
        <div
          data-testid="white-split-card"
          className="p-3.5 bg-ivory text-pitch border-2 border-ivory rounded-sm flex items-center justify-between gap-2"
        >
          <div>
            <div className="text-[10px] font-bold uppercase opacity-75">♔ WHITE PIECES</div>
            <div className="font-display font-extrabold text-xl mt-0.5">
              {whiteStats.games > 0 ? `${whiteStats.winRate}% W` : '—'}
            </div>
          </div>
          <div className="text-right text-[11px] font-bold">
            {whiteStats.games.toLocaleString()} GM
          </div>
        </div>

        <div
          data-testid="black-split-card"
          className="p-3.5 bg-neutral-900 text-ivory border-2 border-neutral-600 rounded-sm flex items-center justify-between gap-2"
        >
          <div>
            <div className="text-[10px] font-bold uppercase text-neutral-400">♚ BLACK PIECES</div>
            <div className="font-display font-extrabold text-xl text-limeclock mt-0.5">
              {blackStats.games > 0 ? `${blackStats.winRate}% W` : '—'}
            </div>
          </div>
          <div className="text-right text-[11px] font-bold text-neutral-300">
            {blackStats.games.toLocaleString()} GM
          </div>
        </div>
      </div>
    </div>
  );
}
