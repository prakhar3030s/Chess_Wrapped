export interface NavbarProps {
  year: number;
  sfxEnabled: boolean;
  onToggleSfx: () => void;
  onGoHome: () => void;
  onRivalryClick?: () => void;
  activeMode?: 'solo' | 'rivalry';
}

export function Navbar({
  year,
  sfxEnabled,
  onToggleSfx,
  onGoHome,
  onRivalryClick,
  activeMode = 'solo',
}: NavbarProps) {
  const isRivalry = activeMode === 'rivalry';

  return (
    <header className="sticky top-0 z-40 bg-pitch/95 backdrop-blur-md border-b-2 border-neutral-800">
      <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          data-testid="nav-home-btn"
          onClick={onGoHome}
          className="flex items-center gap-2.5 group text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-limeclock rounded-sm cursor-pointer"
        >
          <div className="w-9 h-9 bg-limeclock text-pitch flex items-center justify-center border-2 border-ivory font-display font-extrabold text-xl rounded-sm shadow-[2px_2px_0px_#F4F1EA] group-hover:translate-x-[-1px] group-hover:translate-y-[-1px] transition-transform">
            ♞
          </div>
          <div>
            <div className="font-mono font-bold text-xs sm:text-sm tracking-widest uppercase text-ivory leading-none">
              CHESS WRAPPED <span className="text-limeclock">// {year}</span>
            </div>
            <div className="font-mono text-[10px] text-neutral-400 tracking-wider uppercase mt-0.5">
              64 SQUARES • ZERO LOGIN
            </div>
          </div>
        </button>

        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex bg-neutral-900 border-2 border-neutral-700 rounded-sm p-0.5">
            <button
              type="button"
              data-testid="nav-solo-btn"
              onClick={onGoHome}
              aria-current={!isRivalry ? 'page' : undefined}
              className={`px-3 py-1.5 font-mono text-[11px] sm:text-xs font-bold uppercase tracking-wider rounded-sm transition-colors cursor-pointer ${
                !isRivalry ? 'bg-limeclock text-pitch' : 'text-neutral-400 hover:text-ivory'
              }`}
            >
              Solo Wrapped
            </button>
            <button
              type="button"
              data-testid="nav-rivalry-btn"
              onClick={onRivalryClick}
              aria-current={isRivalry ? 'page' : undefined}
              title="2-Player Rivalry & Head-to-Head Mode"
              className={`px-3 py-1.5 font-mono text-[11px] sm:text-xs font-bold uppercase tracking-wider rounded-sm transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                isRivalry ? 'bg-limeclock text-pitch' : 'text-neutral-400 hover:text-ivory'
              }`}
            >
              <span>2P Rivalry</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="sfx-toggle-btn"
            aria-pressed={sfxEnabled}
            onClick={onToggleSfx}
            title="Toggle Wooden Piece & Clock SFX"
            className={`px-2.5 py-1.5 border-2 font-mono text-[11px] font-bold uppercase tracking-wider rounded-sm flex items-center gap-1.5 transition-colors cursor-pointer ${
              sfxEnabled
                ? 'bg-limeclock text-pitch border-pitch'
                : 'bg-neutral-900 border-neutral-700 hover:border-limeclock text-neutral-300'
            }`}
          >
            {sfxEnabled ? '🔊 SFX: ON' : '🔇 SFX: OFF'}
          </button>
        </div>
      </div>
    </header>
  );
}
