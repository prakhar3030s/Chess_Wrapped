export interface NotFoundViewProps {
  pathname: string;
  onReturnHome: () => void;
}

export function NotFoundView({ pathname, onReturnHome }: NotFoundViewProps) {
  return (
    <section
      data-testid="not-found-view"
      className="max-w-2xl mx-auto py-8 sm:py-14 animate-slide-in"
    >
      <div className="bg-neutral-950 border-2 border-ivory shadow-[6px_6px_0px_#C8F92E] rounded-sm p-6 sm:p-10 space-y-6">
        <div className="inline-flex items-center gap-2 px-3 py-1 bg-flagred/15 border border-flagred rounded-sm font-mono text-xs font-bold uppercase tracking-widest text-flagred">
          ERROR 404 // ILLEGAL MOVE
        </div>

        <div className="space-y-2">
          <h1 className="font-display font-extrabold text-4xl sm:text-6xl uppercase tracking-tight text-ivory leading-none">
            SQUARE NOT FOUND.
          </h1>
          <p className="font-mono text-xs sm:text-sm text-neutral-400 break-all">
            Unknown path: <span className="text-ivory">{pathname || '/'}</span>
          </p>
        </div>

        <p className="font-sans text-sm sm:text-base text-neutral-300 leading-relaxed">
          There is no Chess Wrapped board at this address. Head back to the home square to generate
          your year in chess or launch a 2-Player Rivalry showdown.
        </p>

        <div className="pt-2">
          <button
            type="button"
            data-testid="not-found-home-btn"
            onClick={onReturnHome}
            className="px-6 py-3.5 bg-limeclock text-pitch font-display font-extrabold text-sm sm:text-base uppercase tracking-wide rounded-sm brutal-btn cursor-pointer"
          >
            Return Home →
          </button>
        </div>
      </div>
    </section>
  );
}
