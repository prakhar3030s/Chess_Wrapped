import { FitText } from '../FitText.js';
import type { SlideProps } from './Slide1Identity.js';

export function Slide6TiltDiagnosis({ stats }: SlideProps) {
  const hasDayGames = stats.dayWinRate !== null && stats.dayGames > 0;
  const hasMidnightGames =
    stats.midnightStatus !== 'no_midnight_games' &&
    stats.midnightWinRate !== null &&
    stats.midnightGames > 0;
  const hasTiltSpiral = stats.worstTilt.losses >= 2;

  return (
    <div data-testid="slide-6" className="animate-slide-in space-y-5 min-w-0">
      <span className="font-mono text-xs font-bold uppercase tracking-widest text-flagred">
        06 // THE 2 AM TILT DIAGNOSIS
      </span>

      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        <div
          data-testid="daytime-winrate-card"
          className="cq-tile p-3 sm:p-4 bg-neutral-900 border-2 border-limeclock rounded-sm overflow-hidden"
        >
          <FitText
            className="font-mono text-[10px] uppercase text-neutral-400"
            minFontSizePx={7.5}
            maxFontSizePx={10}
          >
            DAYTIME (08:00–22:00)
          </FitText>
          <FitText
            className="font-display font-extrabold cq-stat-md text-limeclock mt-1"
            minFontSizePx={16}
            maxFontSizePx={36}
          >
            {hasDayGames ? `${stats.dayWinRate}%` : '—'}
          </FitText>
          <div className="font-mono text-[11px] text-neutral-400 mt-1 truncate">
            {hasDayGames ? `${stats.dayGames.toLocaleString('en-US')} games` : '0 daytime games'}
          </div>
        </div>

        <div
          data-testid="midnight-winrate-card"
          className="cq-tile p-3 sm:p-4 bg-neutral-900 border-2 border-flagred rounded-sm overflow-hidden"
        >
          <FitText
            className="font-mono text-[10px] uppercase text-neutral-400"
            minFontSizePx={7.5}
            maxFontSizePx={10}
          >
            AFTER MIDNIGHT (00:00–05:00)
          </FitText>
          <FitText
            className="font-display font-extrabold cq-stat-md text-flagred mt-1"
            minFontSizePx={16}
            maxFontSizePx={36}
          >
            {hasMidnightGames ? `${stats.midnightWinRate}%` : '—'}
          </FitText>
          <div className="font-mono text-[11px] text-neutral-400 mt-1 truncate">
            {hasMidnightGames
              ? `${stats.midnightGames.toLocaleString('en-US')} games`
              : '0 games after midnight'}
          </div>
        </div>
      </div>

      {hasTiltSpiral ? (
        <div
          data-testid="tilt-alert-box"
          className="cq-tile p-4 sm:p-5 bg-neutral-950 border-2 border-flagred animate-alert-border rounded-sm space-y-2 overflow-hidden"
        >
          <div className="font-mono text-xs font-bold uppercase text-flagred tracking-widest">
            ⚠ WORST TILT SPIRAL DETECTED
          </div>
          <div className="font-display font-extrabold text-xl sm:text-3xl text-ivory leading-tight break-words">
            {stats.worstTilt.losses} STRAIGHT LOSSES IN {stats.worstTilt.minutes} MIN
          </div>
          <div className="font-mono text-xs text-neutral-300">
            {stats.worstTilt.dateStr}
            {stats.worstTilt.eloDrop > 0 ? ` • -${stats.worstTilt.eloDrop} ELO EVAPORATED` : ''}
          </div>
        </div>
      ) : (
        <div
          data-testid="no-tilt-box"
          className="p-4 sm:p-5 bg-neutral-900 border-2 border-limeclock rounded-sm space-y-1.5"
        >
          <div className="font-mono text-xs font-bold uppercase text-limeclock tracking-widest">
            TILT TELEMETRY CLEAR
          </div>
          <div className="font-display font-extrabold text-xl sm:text-2xl text-ivory">
            No tilt spirals detected
          </div>
          <div className="font-mono text-xs text-neutral-400">
            Steady composure — no multi-loss spirals within 45-minute windows.
          </div>
        </div>
      )}

      {/* One More Game Requeue Stat */}
      <div
        data-testid="one-more-game-stat"
        className="p-4 bg-neutral-900 border border-neutral-700 rounded-sm flex items-center justify-between gap-4 min-w-0 overflow-hidden"
      >
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[10px] font-bold uppercase text-blitzamber tracking-wider">
            &ldquo;ONE MORE GAME&rdquo; INSTANT REQUEUE
          </div>
          <div className="font-mono text-xs text-neutral-300 mt-1">
            Requeued within 60 seconds after a loss
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="font-display font-extrabold text-2xl text-blitzamber">
            {stats.oneMoreGamePct}%
          </div>
          <div className="font-mono text-[11px] text-neutral-400">
            {stats.oneMoreGameCount.toLocaleString('en-US')} games &lt; 60s
          </div>
        </div>
      </div>
    </div>
  );
}
