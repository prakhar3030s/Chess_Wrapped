import type { ChessWrappedStats } from '../../types/index.js';
import { FitText } from '../FitText.js';

export interface Slide7ArchetypeProps {
  stats: ChessWrappedStats;
  onUnveilBento: () => void;
}

export function Slide7Archetype({ stats, onUnveilBento }: Slide7ArchetypeProps) {
  return (
    <div data-testid="slide-7" className="animate-slide-in text-center space-y-6 py-4 min-w-0">
      <div className="font-mono text-xs font-bold uppercase tracking-[0.25em] text-limeclock">
        07 // YOUR {stats.year} CHESS CLASS
      </div>

      <FitText
        as="h2"
        testId="archetype-name"
        className="font-serif italic text-5xl sm:text-7xl text-ivory leading-tight"
        align="center"
        minFontSizePx={24}
        maxFontSizePx={72}
        italicPadPx={10}
      >
        {stats.archetype.name}
      </FitText>

      <p
        data-testid="archetype-roast"
        className="text-neutral-300 text-base sm:text-lg max-w-lg mx-auto leading-relaxed"
      >
        {stats.archetype.roast}
      </p>

      <div className="pt-2">
        <button
          type="button"
          data-testid="unveil-bento-btn"
          onClick={onUnveilBento}
          className="px-6 py-3.5 bg-limeclock text-pitch font-display font-extrabold text-base uppercase tracking-wide rounded-sm brutal-btn cursor-pointer"
        >
          UNVEIL MY BENTO CARD →
        </button>
      </div>
    </div>
  );
}
