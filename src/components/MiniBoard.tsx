import { useMemo } from 'react';
import { replaySanToBoardState, type PieceSymbol } from '../engine/miniBoard.js';
import type { PlayerColor } from '../types/index.js';

export interface MiniBoardProps {
  sanMoves: ReadonlyArray<string>;
  orientation?: PlayerColor;
  highlightKingColor?: PlayerColor;
  showLastMove?: boolean;
  caption?: string;
  maxPlies?: number;
  className?: string;
  testId?: string;
}

const LIGHT_SQUARE = '#EAE5D9';
const DARK_SQUARE = '#2B2B2B';
const LAST_MOVE_TINT = 'rgba(200, 249, 46, 0.32)';
const KING_HIGHLIGHT_FILL = '#FF3B30';

function renderPieceGlyph(type: PieceSymbol, color: PlayerColor) {
  const fill = color === 'white' ? '#F4F1EA' : '#0A0A0A';
  const stroke = color === 'white' ? '#0A0A0A' : '#F4F1EA';
  const strokeWidth = 1.4;

  switch (type) {
    case 'P':
      return (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
          <circle cx="16" cy="9.5" r="3.4" />
          <path d="M12.2 14.2c0-1.3 1.7-2.2 3.8-2.2s3.8.9 3.8 2.2c0 .9-.7 1.6-1.6 2l1.8 6.8H12l1.8-6.8c-.9-.4-1.6-1.1-1.6-2Z" />
          <rect x="9.5" y="23" width="13" height="3.2" rx="0.8" />
        </g>
      );
    case 'R':
      return (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
          <path d="M9.5 7.5h2.6v2.2h2.4V7.5h3v2.2h2.4V7.5h2.6v4.6l-1.8 1.6v8.8l1.5 1.8v2H9.8v-2l1.5-1.8v-8.8l-1.8-1.6V7.5Z" />
          <line x1="11.5" y1="22.5" x2="20.5" y2="22.5" />
        </g>
      );
    case 'N':
      return (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
          <path d="M10.5 23.2c.6-4.2 2.4-6.9 5-8.4-1.3-.3-2.5.1-3.6.7l-1.6-1.9c1.2-2.6 3.1-4.8 5.2-5.7l1-1.7 1.8 1.5c2.8.7 4.7 3.4 4.8 7.3.1 2.7-.5 5.4-1.5 8.2H10.5Z" />
          <rect x="9.2" y="23.2" width="13.6" height="3" rx="0.8" />
          <circle cx="15.2" cy="11.3" r="0.9" fill={stroke} stroke="none" />
        </g>
      );
    case 'B':
      return (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
          <circle cx="16" cy="6.6" r="1.7" />
          <path d="M16 8.6c3.2 2.1 4.8 5.1 4.2 8.2-.4 2-1.5 3.6-1.5 5.7h-5.4c0-2.1-1.1-3.7-1.5-5.7-.6-3.1 1-6.1 4.2-8.2Z" />
          <line x1="14.2" y1="13.2" x2="17.8" y2="16.8" />
          <line x1="17.8" y1="13.2" x2="14.2" y2="16.8" />
          <rect x="9.5" y="22.8" width="13" height="3.2" rx="0.8" />
        </g>
      );
    case 'Q':
      return (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
          <circle cx="7.5" cy="9.5" r="1.4" />
          <circle cx="11.5" cy="7.5" r="1.4" />
          <circle cx="16" cy="6.8" r="1.5" />
          <circle cx="20.5" cy="7.5" r="1.4" />
          <circle cx="24.5" cy="9.5" r="1.4" />
          <path d="M8.2 11.2l3.3 7.3 1.1-9.3 3.4 8.3 3.4-8.3 1.1 9.3 3.3-7.3-2.2 11.6H10.4L8.2 11.2Z" />
          <rect x="9.5" y="22.8" width="13" height="3.2" rx="0.8" />
        </g>
      );
    case 'K':
      return (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinejoin="round">
          <line x1="16" y1="5.2" x2="16" y2="9.8" strokeWidth="1.8" />
          <line x1="13.7" y1="7.2" x2="18.3" y2="7.2" strokeWidth="1.8" />
          <path d="M16 10c2.1 0 3.7 1.1 4.3 2.7 1.9-.6 3.9.4 4.3 2.5.4 2.1-.8 4.4-2.5 5.4l-.8 2.2H10.7l-.8-2.2c-1.7-1-2.9-3.3-2.5-5.4.4-2.1 2.4-3.1 4.3-2.5.6-1.6 2.2-2.7 4.3-2.7Z" />
          <rect x="9.5" y="22.8" width="13" height="3.2" rx="0.8" />
        </g>
      );
  }
}

export function MiniBoard({
  sanMoves,
  orientation = 'white',
  highlightKingColor,
  showLastMove = true,
  caption,
  maxPlies,
  className = '',
  testId,
}: MiniBoardProps) {
  const boardState = useMemo(() => replaySanToBoardState(sanMoves, maxPlies), [sanMoves, maxPlies]);

  const highlightedKingSquare = highlightKingColor
    ? boardState.kingSquares[highlightKingColor]
    : null;

  const ariaLabel = useMemo(() => {
    const orientationLabel = orientation === 'black' ? 'Black perspective' : 'White perspective';
    const pliesText = `${boardState.pliesApplied} plies`;
    const highlightText = highlightedKingSquare
      ? `, ${highlightKingColor} king highlighted on ${highlightedKingSquare}`
      : '';
    return caption
      ? `${caption} (${orientationLabel}, ${pliesText}${highlightText})`
      : `Chess mini-board (${orientationLabel}, ${pliesText}${highlightText})`;
  }, [boardState.pliesApplied, caption, highlightKingColor, highlightedKingSquare, orientation]);

  const cells: Array<{
    vr: number;
    vc: number;
    rank: number;
    file: number;
    algebraic: string;
    isLight: boolean;
  }> = [];

  for (let vr = 0; vr < 8; vr++) {
    const rank = orientation === 'white' ? 7 - vr : vr;
    for (let vc = 0; vc < 8; vc++) {
      const file = orientation === 'white' ? vc : 7 - vc;
      const algebraic = `${String.fromCharCode(97 + file)}${String.fromCharCode(49 + rank)}`;
      const isLight = (rank + file) % 2 === 1;
      cells.push({ vr, vc, rank, file, algebraic, isLight });
    }
  }

  return (
    <figure className={`inline-flex flex-col items-center gap-2 ${className}`.trim()}>
      <svg
        viewBox="0 0 256 256"
        role="img"
        aria-label={ariaLabel}
        data-testid={testId}
        className="w-full max-w-[240px] aspect-square border-2 border-ivory bg-pitch rounded-sm block select-none"
      >
        {/* 64 Squares */}
        {cells.map(({ vr, vc, algebraic, isLight }) => {
          const x = vc * 32;
          const y = vr * 32;
          const isKingHighlight = highlightedKingSquare === algebraic;
          const isLastMoveSquare =
            !isKingHighlight &&
            showLastMove &&
            boardState.lastMove !== null &&
            (boardState.lastMove.from === algebraic || boardState.lastMove.to === algebraic);

          const baseFill = isKingHighlight
            ? KING_HIGHLIGHT_FILL
            : isLight
              ? LIGHT_SQUARE
              : DARK_SQUARE;

          return (
            <g key={`sq-${algebraic}`}>
              <rect
                x={x}
                y={y}
                width={32}
                height={32}
                fill={baseFill}
                data-square={algebraic}
                data-king-highlight={isKingHighlight ? 'true' : undefined}
              />
              {isLastMoveSquare && (
                <rect
                  x={x}
                  y={y}
                  width={32}
                  height={32}
                  fill={LAST_MOVE_TINT}
                  pointerEvents="none"
                />
              )}
            </g>
          );
        })}

        {/* Edge rank & file coordinates */}
        {cells.map(({ vr, vc, rank, file, algebraic, isLight }) => {
          const x = vc * 32;
          const y = vr * 32;
          const isKingHighlight = highlightedKingSquare === algebraic;
          const coordColor = isKingHighlight ? '#F4F1EA' : isLight ? DARK_SQUARE : LIGHT_SQUARE;

          return (
            <g key={`coord-${algebraic}`} pointerEvents="none">
              {vc === 0 && (
                <text
                  x={x + 2.5}
                  y={y + 9}
                  fontSize="7.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                  fill={coordColor}
                  opacity={0.78}
                >
                  {String.fromCharCode(49 + rank)}
                </text>
              )}
              {vr === 7 && (
                <text
                  x={x + 25}
                  y={y + 29.5}
                  fontSize="7.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                  fill={coordColor}
                  opacity={0.78}
                >
                  {String.fromCharCode(97 + file)}
                </text>
              )}
            </g>
          );
        })}

        {/* Chess Pieces */}
        {cells.map(({ vr, vc, rank, file, algebraic }) => {
          const piece = boardState.squares[rank]?.[file];
          if (!piece) return null;
          return (
            <g
              key={`piece-${algebraic}-${piece.color}-${piece.type}`}
              transform={`translate(${vc * 32}, ${vr * 32})`}
              data-piece={`${piece.color}-${piece.type}`}
              data-square={algebraic}
            >
              {renderPieceGlyph(piece.type, piece.color)}
            </g>
          );
        })}
      </svg>

      {caption && (
        <figcaption className="font-mono text-[11px] text-neutral-400 uppercase tracking-wider text-center">
          {caption}
        </figcaption>
      )}
    </figure>
  );
}
