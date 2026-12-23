import { useMemo } from 'react';
import { replaySanToBoardState } from '../../engine/miniBoard.js';
import type { PlayerColor } from '../../types/index.js';
import { isSafeHttpUrl } from '../../utils/urlSafety.js';
import { ExternalLinkIcon } from '../Icons.js';
import { MiniBoard } from '../MiniBoard.js';
import type { SlideProps } from './Slide1Identity.js';

export function Slide5HighsLows({ stats }: SlideProps) {
  const { giantKiller, fastestCollapse } = stats;

  const collapseBoardMeta = useMemo(() => {
    if (!fastestCollapse?.sanMoves || fastestCollapse.sanMoves.length === 0) {
      return null;
    }
    const state = replaySanToBoardState(fastestCollapse.sanMoves);
    const inferredColor: PlayerColor =
      fastestCollapse.myColor ?? state.checkedColor ?? state.turn ?? 'white';
    return {
      sanMoves: fastestCollapse.sanMoves,
      color: inferredColor,
      isMate: state.isCheckmate,
    };
  }, [fastestCollapse]);

  const hasValidCollapseUrl = isSafeHttpUrl(fastestCollapse?.url);

  return (
    <div data-testid="slide-5" className="animate-slide-in space-y-5">
      <span className="font-mono text-xs font-bold uppercase tracking-widest text-indigo-400">
        05 // HIGHS &amp; LOWS
      </span>

      {/* Giant Killer Upset Card */}
      <div
        data-testid="giant-killer-card"
        className="p-5 bg-cobalt text-ivory border-2 border-ivory shadow-[4px_4px_0px_#C8F92E] rounded-sm"
      >
        <div className="font-mono text-xs uppercase tracking-widest opacity-85">
          BIGGEST GIANT-KILLER UPSET
        </div>
        {giantKiller ? (
          <>
            <div className="font-display font-extrabold text-3xl sm:text-4xl mt-1">
              BEAT {giantKiller.oppRating}{' '}
              <span className="text-limeclock">(+{Math.max(0, giantKiller.diff)} ELO)</span>
            </div>
            <div className="font-mono text-xs mt-2 opacity-90">
              While rated {giantKiller.myRating} vs @{giantKiller.oppName}
            </div>
          </>
        ) : (
          <div className="font-mono text-sm mt-2 opacity-90">
            No higher-rated upset victories recorded this season.
          </div>
        )}
      </div>

      {/* Fastest Collapse Card */}
      <div
        data-testid="fastest-collapse-card"
        className="p-5 bg-neutral-900 border-2 border-flagred rounded-sm"
      >
        {fastestCollapse ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-2 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs uppercase text-flagred font-bold">
                  FASTEST COLLAPSE
                </span>
                {fastestCollapse.moves < 15 && (
                  <span
                    data-testid="under-15-badge"
                    className="px-2 py-0.5 bg-flagred text-pitch font-mono text-[10px] font-bold uppercase rounded-sm"
                  >
                    &lt; 15 MOVES
                  </span>
                )}
              </div>

              <div className="font-display font-extrabold text-2xl sm:text-3xl text-ivory">
                LOST IN {fastestCollapse.moves} MOVES
              </div>

              <div className="font-mono text-xs text-neutral-400">
                vs @{fastestCollapse.oppName} • {fastestCollapse.timeClass.toUpperCase()}
              </div>

              {hasValidCollapseUrl && (
                <div className="pt-1">
                  <a
                    href={fastestCollapse.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="inspect-crime-scene-link"
                    className="inline-flex items-center gap-1.5 px-4 py-2 bg-flagred text-pitch font-mono text-xs font-bold uppercase rounded-sm hover:opacity-90"
                  >
                    <span>Inspect Crime Scene</span>
                    <ExternalLinkIcon className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}

              {!collapseBoardMeta && (
                <p
                  data-testid="collapse-board-fallback"
                  className="font-mono text-[11px] text-neutral-400 pt-1"
                >
                  Final move sequence unavailable for this archived game.
                </p>
              )}
            </div>

            {collapseBoardMeta && (
              <div className="shrink-0 flex justify-center">
                <MiniBoard
                  sanMoves={collapseBoardMeta.sanMoves}
                  orientation={collapseBoardMeta.color}
                  highlightKingColor={collapseBoardMeta.color}
                  caption={
                    collapseBoardMeta.isMate
                      ? 'Final Checkmate Position'
                      : 'Final Collapse Position'
                  }
                  testId="slide5-miniboard"
                  className="w-[168px]"
                />
              </div>
            )}
          </div>
        ) : (
          <div>
            <div className="font-mono text-xs uppercase text-flagred font-bold">
              FASTEST COLLAPSE
            </div>
            <div className="font-mono text-sm text-neutral-300 mt-2">
              Zero quick collapses recorded — solid survival instincts.
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
