import type { PlayerColor } from '../types/index.js';
import {
  applySanPly,
  createInitialSquares,
  findKingCoords,
  isKingInCheck,
  toAlgebraic,
  type BoardPiece,
  type PieceSymbol,
  type SquareGrid,
} from './chessBoardCore.js';

export type { BoardPiece, PieceSymbol };

export interface MiniBoardState {
  /** 8x8 grid indexed [rank0to7][file0to7] (rank 0 = rank '1', file 0 = file 'a') */
  squares: (BoardPiece | null)[][];
  kingSquares: { white: string | null; black: string | null };
  lastMove: { from: string; to: string } | null;
  turn: PlayerColor;
  pliesApplied: number;
  isCheckmate: boolean;
  checkedColor: PlayerColor | null;
}

function computeKingSquares(squares: SquareGrid): { white: string | null; black: string | null } {
  const w = findKingCoords(squares, 'white');
  const b = findKingCoords(squares, 'black');
  return {
    white: w ? toAlgebraic(w[0], w[1]) : null,
    black: b ? toAlgebraic(b[0], b[1]) : null,
  };
}

/**
 * Replays a sequence of SAN moves onto a standard 8x8 chess board up to `maxPlies`.
 * Never throws; breaks cleanly on empty, malformed, or unrecognized SAN tokens.
 */
export function replaySanToBoardState(
  sanMoves: ReadonlyArray<string>,
  maxPlies?: number,
): MiniBoardState {
  const squares = createInitialSquares();
  const safeMoves = Array.isArray(sanMoves) ? sanMoves : [];

  const limit =
    maxPlies === undefined
      ? safeMoves.length
      : Number.isNaN(maxPlies)
        ? 0
        : Math.max(0, Math.floor(maxPlies));

  const targetCount = Math.min(safeMoves.length, limit);

  let turn: PlayerColor = 'white';
  let pliesApplied = 0;
  let lastMove: { from: string; to: string } | null = null;
  let isCheckmate = false;
  let checkedColor: PlayerColor | null = null;
  let epRank = -1;
  let epFile = -1;

  for (let ply = 0; ply < targetCount; ply++) {
    const rawToken = safeMoves[ply];
    const res = applySanPly(squares, rawToken, turn, epRank, epFile, { strict: true });
    if (!res.applied) {
      break;
    }

    const nextTurn: PlayerColor = turn === 'white' ? 'black' : 'white';
    epRank = res.nextEpRank;
    epFile = res.nextEpFile;
    pliesApplied++;
    lastMove = res.from && res.to ? { from: res.from, to: res.to } : lastMove;
    isCheckmate = res.hasMate;
    checkedColor = isKingInCheck(squares, nextTurn)
      ? nextTurn
      : res.hasMate || res.hasCheck
        ? nextTurn
        : null;
    turn = nextTurn;
  }

  return {
    squares,
    kingSquares: computeKingSquares(squares),
    lastMove,
    turn,
    pliesApplied,
    isCheckmate,
    checkedColor,
  };
}

const CANONICAL_OPENING_MOVES: Record<string, readonly string[]> = {
  "king's gambit": ['e4', 'e5', 'f4', 'exf4', 'Nf3', 'g5'],
  'stafford gambit': ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'Nc6', 'Nxc6', 'dxc6'],
  'englund gambit': ['d4', 'e5', 'dxe5', 'Nc6', 'Nf3', 'Qe7'],
  'evans gambit': ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'b4', 'Bxb4'],
  'benko gambit': ['d4', 'Nf6', 'c4', 'c5', 'd5', 'b5'],
  'smith-morra gambit': ['e4', 'c5', 'd4', 'cxd4', 'c3', 'dxc3', 'Nxc3'],
  'vienna gambit': ['e4', 'e5', 'Nc3', 'Nf6', 'f4', 'd5'],
  'danish gambit': ['e4', 'e5', 'd4', 'exd4', 'c3', 'dxc3', 'Bc4'],
  'vienna game': ['e4', 'e5', 'Nc3', 'Nf6', 'Bc4', 'Nxe4', 'Qh5'],
  'sicilian defense': ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3'],
  'london system': ['d4', 'd5', 'Bf4', 'Nf6', 'e3', 'e6', 'Nf3', 'c5', 'c3'],
  'caro-kann defense': ['e4', 'c6', 'd4', 'd5', 'Nc3', 'dxe4', 'Nxe4', 'Bf5'],
  'french defense': ['e4', 'e6', 'd4', 'd5', 'Nc3', 'Nf6', 'Bg5'],
  'slav defense': ['d4', 'd5', 'c4', 'c6', 'Nf3', 'Nf6', 'Nc3', 'dxc4'],
  "queen's gambit": ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5'],
  'italian game': ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6'],
  'ruy lopez': ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O'],
  "king's indian attack": ['Nf3', 'd5', 'g3', 'Nf6', 'Bg2', 'c6', 'O-O'],
  "king's indian": ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'Bg7', 'e4', 'd6'],
  'scandinavian defense': ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qa5'],
  'english opening': ['c4', 'e5', 'Nc3', 'Nf6', 'g3', 'd5', 'cxd5', 'Nxd5'],
  'scotch game': ['e4', 'e5', 'Nf3', 'Nc6', 'd4', 'exd4', 'Nxd4'],
  "petrov's defense": ['e4', 'e5', 'Nf3', 'Nf6', 'Nxe5', 'd6', 'Nf3', 'Nxe4'],
  'modern / pirc': ['e4', 'g6', 'd4', 'Bg7', 'Nc3', 'd6'],
  'modern defense': ['e4', 'g6', 'd4', 'Bg7', 'Nc3', 'd6'],
  'nimzo-indian': ['d4', 'Nf6', 'c4', 'e6', 'Nc3', 'Bb4'],
  'grunfeld defense': ['d4', 'Nf6', 'c4', 'g6', 'Nc3', 'd5'],
  "queen's indian": ['d4', 'Nf6', 'c4', 'e6', 'Nf3', 'b6'],
  'catalan opening': ['d4', 'Nf6', 'c4', 'e6', 'g3', 'd5', 'Bg2'],
  'four knights': ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3', 'Nf6'],
  'philidor defense': ['e4', 'e5', 'Nf3', 'd6', 'd4', 'Nf6'],
  'alekhine defense': ['e4', 'Nf6', 'e5', 'Nd5', 'd4', 'd6'],
  'dutch defense': ['d4', 'f5', 'c4', 'Nf6', 'g3', 'e6'],
  "bird's opening": ['f4', 'd5', 'Nf3', 'Nf6', 'e3', 'g6'],
  'reti opening': ['Nf3', 'd5', 'c4', 'e6', 'g3', 'Nf6'],
  'bongcloud / irregular': ['e4', 'e5', 'Ke2', 'Nc6', 'Ke1'],
  "queen's pawn game": ['d4', 'd5', 'Nf3', 'Nf6', 'e3'],
  "king's pawn game": ['e4', 'e5', 'Nf3', 'Nc6'],
};

const FALLBACK_OPENING_MOVES: readonly string[] = ['e4', 'e5', 'Nf3', 'Nc6'];

/**
 * Deterministic lookup of canonical SAN moves for a normalized opening family.
 * Always returns a fresh copy of valid SAN moves, with a safe fallback.
 */
export function getCanonicalOpeningMoves(openingName?: string): string[] {
  if (!openingName) {
    return [...FALLBACK_OPENING_MOVES];
  }

  const normalizedKey = openingName
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/ü/g, 'u')
    .replace(/é/g, 'e')
    .replace(/\s+/g, ' ')
    .trim();

  const exact = CANONICAL_OPENING_MOVES[normalizedKey];
  if (exact) {
    return [...exact];
  }

  for (const [key, moves] of Object.entries(CANONICAL_OPENING_MOVES)) {
    if (normalizedKey.includes(key) || key.includes(normalizedKey)) {
      return [...moves];
    }
  }

  return [...FALLBACK_OPENING_MOVES];
}
