import type { SlideProps } from './Slide1Identity.js';

export function Slide2Distance({ stats }: SlideProps) {
  return (
    <div data-testid="slide-2" className="animate-slide-in space-y-6">
      <span className="font-mono text-xs font-bold uppercase tracking-widest text-blitzamber">
        02 // DISTANCE ON THE BOARD
      </span>

      <h2
        data-testid="slide2-total-moves"
        className="font-display font-extrabold text-5xl sm:text-7xl text-limeclock leading-none"
      >
        {stats.totalMoves.toLocaleString()}
      </h2>

      <div className="font-mono text-sm uppercase tracking-wider text-neutral-300">
        TOTAL MOVES PLAYED IN {stats.year}
      </div>

      <div className="p-5 bg-neutral-900 border-2 border-ivory shadow-[4px_4px_0px_#FFB020] rounded-sm space-y-2">
        <p className="text-lg sm:text-xl leading-relaxed text-ivory">
          Across <strong className="text-limeclock">{stats.totalGames.toLocaleString()}</strong>{' '}
          games (averaging <strong>{stats.avgMoves} moves/game</strong>), you pushed pieces far
          enough to march a pawn{' '}
          <span className="font-serif italic text-3xl text-blitzamber">
            {stats.pawnKm} kilometers
          </span>
          .
        </p>
      </div>

      <div className="grid grid-cols-3 gap-3 font-mono text-xs">
        <div className="p-3 bg-neutral-900 border border-neutral-700 rounded-sm">
          <div className="text-[10px] text-neutral-400 uppercase">WINS</div>
          <div className="text-lg font-bold text-limeclock mt-0.5">
            {stats.wins.toLocaleString()}
          </div>
        </div>
        <div className="p-3 bg-neutral-900 border border-neutral-700 rounded-sm">
          <div className="text-[10px] text-neutral-400 uppercase">DRAWS</div>
          <div className="text-lg font-bold text-ivory mt-0.5">{stats.draws.toLocaleString()}</div>
        </div>
        <div className="p-3 bg-neutral-900 border border-neutral-700 rounded-sm">
          <div className="text-[10px] text-neutral-400 uppercase">LOSSES</div>
          <div className="text-lg font-bold text-flagred mt-0.5">
            {stats.losses.toLocaleString()}
          </div>
        </div>
      </div>
    </div>
  );
}
