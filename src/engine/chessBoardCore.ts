import type { PlayerColor } from '../types/index.js';

export type PieceSymbol = 'P' | 'N' | 'B' | 'R' | 'Q' | 'K';

export interface BoardPiece {
  type: PieceSymbol;
  color: PlayerColor;
}

export type SquareGrid = (BoardPiece | null)[][];

export interface SanPlyResult {
  applied: boolean;
  from: string | null;
  to: string | null;
  nextEpRank: number;
  nextEpFile: number;
  castling: 'kingside' | 'queenside' | null;
  isEnPassant: boolean;
  underpromotion: 'knight' | 'bishop' | 'rook' | null;
  hasCheck: boolean;
  hasMate: boolean;
}

export const PIECE_LETTER_TO_SYMBOL: Record<string, PieceSymbol> = {
  N: 'N',
  B: 'B',
  R: 'R',
  Q: 'Q',
  K: 'K',
};

export const ORTHO_DIRS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

export const DIAG_DIRS: readonly [number, number][] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

export const KNIGHT_OFFSETS: readonly [number, number][] = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];

export function createInitialSquares(): SquareGrid {
  const squares: SquareGrid = Array.from({ length: 8 }, () =>
    Array.from({ length: 8 }, () => null),
  );
  const backRank: PieceSymbol[] = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];

  for (let f = 0; f < 8; f++) {
    squares[0][f] = { type: backRank[f], color: 'white' };
    squares[1][f] = { type: 'P', color: 'white' };
    squares[6][f] = { type: 'P', color: 'black' };
    squares[7][f] = { type: backRank[f], color: 'black' };
  }

  return squares;
}

export function toAlgebraic(rank: number, file: number): string {
  return `${String.fromCharCode(97 + file)}${String.fromCharCode(49 + rank)}`;
}

export function fileCharToIndex(ch: string): number {
  return ch.charCodeAt(0) - 97;
}

export function rankCharToIndex(ch: string): number {
  return ch.charCodeAt(0) - 49;
}

export function isInsideBoard(rank: number, file: number): boolean {
  return rank >= 0 && rank < 8 && file >= 0 && file < 8;
}

export function stripSanAnnotations(rawToken: string): {
  clean: string;
  hasCheck: boolean;
  hasMate: boolean;
} {
  const trimmed = rawToken.trim();
  if (!trimmed) {
    return { clean: '', hasCheck: false, hasMate: false };
  }
  const withoutAnnotations = trimmed.replace(/[!?]+$/g, '');
  const hasMate = withoutAnnotations.endsWith('#');
  const hasCheck = withoutAnnotations.endsWith('+');
  const clean = trimmed.replace(/[+#!?]+$/g, '');
  return { clean, hasCheck, hasMate };
}

export function isPathClear(
  squares: SquareGrid,
  fromRank: number,
  fromFile: number,
  toRank: number,
  toFile: number,
): boolean {
  const stepRank = Math.sign(toRank - fromRank);
  const stepFile = Math.sign(toFile - fromFile);

  let r = fromRank + stepRank;
  let f = fromFile + stepFile;
  while (r !== toRank || f !== toFile) {
    if (squares[r][f] !== null) {
      return false;
    }
    r += stepRank;
    f += stepFile;
  }
  return true;
}

export function canPieceReach(
  squares: SquareGrid,
  type: PieceSymbol,
  fromRank: number,
  fromFile: number,
  toRank: number,
  toFile: number,
): boolean {
  if (fromRank === toRank && fromFile === toFile) return false;
  const dr = Math.abs(toRank - fromRank);
  const df = Math.abs(toFile - fromFile);

  switch (type) {
    case 'N':
      return (df === 1 && dr === 2) || (df === 2 && dr === 1);
    case 'B':
      return df === dr && df > 0 && isPathClear(squares, fromRank, fromFile, toRank, toFile);
    case 'R':
      return (
        (df === 0 || dr === 0) &&
        df + dr > 0 &&
        isPathClear(squares, fromRank, fromFile, toRank, toFile)
      );
    case 'Q':
      return (
        ((df === dr && df > 0) || df === 0 || dr === 0) &&
        df + dr > 0 &&
        isPathClear(squares, fromRank, fromFile, toRank, toFile)
      );
    case 'K':
      return df <= 1 && dr <= 1 && df + dr > 0;
    default:
      return false;
  }
}

export function findKingCoords(squares: SquareGrid, color: PlayerColor): [number, number] | null {
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const piece = squares[r][f];
      if (piece && piece.color === color && piece.type === 'K') {
        return [r, f];
      }
    }
  }
  return null;
}

/**
 * Checks whether `color`'s king is attacked by ANY opponent piece type:
 * pawns, knights, king, orthogonal sliders (R/Q), or diagonal sliders (B/Q).
 */
export function isKingInCheck(squares: SquareGrid, color: PlayerColor): boolean {
  const kingCoords = findKingCoords(squares, color);
  if (!kingCoords) return false;
  const [kr, kf] = kingCoords;
  const oppColor: PlayerColor = color === 'white' ? 'black' : 'white';

  // 1. Opponent pawns
  const pawnAttackRank = color === 'white' ? kr + 1 : kr - 1;
  for (const df of [-1, 1]) {
    const pf = kf + df;
    if (isInsideBoard(pawnAttackRank, pf)) {
      const p = squares[pawnAttackRank][pf];
      if (p && p.color === oppColor && p.type === 'P') {
        return true;
      }
    }
  }

  // 2. Opponent knights
  for (const [dr, df] of KNIGHT_OFFSETS) {
    const nr = kr + dr;
    const nf = kf + df;
    if (isInsideBoard(nr, nf)) {
      const p = squares[nr][nf];
      if (p && p.color === oppColor && p.type === 'N') {
        return true;
      }
    }
  }

  // 3. Opponent king
  for (let dr = -1; dr <= 1; dr++) {
    for (let df = -1; df <= 1; df++) {
      if (dr === 0 && df === 0) continue;
      const ar = kr + dr;
      const af = kf + df;
      if (isInsideBoard(ar, af)) {
        const p = squares[ar][af];
        if (p && p.color === oppColor && p.type === 'K') {
          return true;
        }
      }
    }
  }

  // 4. Orthogonal sliders (Rook / Queen)
  for (const [dr, df] of ORTHO_DIRS) {
    let r = kr + dr;
    let f = kf + df;
    while (isInsideBoard(r, f)) {
      const p = squares[r][f];
      if (p !== null) {
        if (p.color === oppColor && (p.type === 'R' || p.type === 'Q')) {
          return true;
        }
        break;
      }
      r += dr;
      f += df;
    }
  }

  // 5. Diagonal sliders (Bishop / Queen)
  for (const [dr, df] of DIAG_DIRS) {
    let r = kr + dr;
    let f = kf + df;
    while (isInsideBoard(r, f)) {
      const p = squares[r][f];
      if (p !== null) {
        if (p.color === oppColor && (p.type === 'B' || p.type === 'Q')) {
          return true;
        }
        break;
      }
      r += dr;
      f += df;
    }
  }

  return false;
}

export function selectNonPinnedCandidate(
  squares: SquareGrid,
  candidates: [number, number][],
  toRank: number,
  toFile: number,
  movingPiece: BoardPiece,
): [number, number] {
  if (candidates.length === 1) return candidates[0];

  const prevTarget = squares[toRank][toFile];
  for (const [cr, cf] of candidates) {
    squares[cr][cf] = null;
    squares[toRank][toFile] = movingPiece;
    const inCheck = isKingInCheck(squares, movingPiece.color);
    squares[cr][cf] = movingPiece;
    squares[toRank][toFile] = prevTarget;
    if (!inCheck) {
      return [cr, cf];
    }
  }

  return candidates[0];
}

export function findPieceCandidates(
  squares: SquareGrid,
  pieceType: PieceSymbol,
  color: PlayerColor,
  toRank: number,
  toFile: number,
  disambFile = -1,
  disambRank = -1,
): [number, number][] {
  const candidates: [number, number][] = [];
  for (let r = 0; r < 8; r++) {
    if (disambRank !== -1 && r !== disambRank) continue;
    for (let f = 0; f < 8; f++) {
      if (disambFile !== -1 && f !== disambFile) continue;
      const p = squares[r][f];
      if (!p || p.color !== color || p.type !== pieceType) continue;
      if (canPieceReach(squares, pieceType, r, f, toRank, toFile)) {
        candidates.push([r, f]);
      }
    }
  }
  return candidates;
}

function unappliedResult(hasCheck = false, hasMate = false): SanPlyResult {
  return {
    applied: false,
    from: null,
    to: null,
    nextEpRank: -1,
    nextEpFile: -1,
    castling: null,
    isEnPassant: false,
    underpromotion: null,
    hasCheck,
    hasMate,
  };
}

/**
 * Applies a single SAN ply onto `squares`.
 * When `strict` is true, invalid/illegal moves return `{ applied: false }` without mutating `squares`.
 * When `strict` is false, falls back resiliently to keep tracking castling/en-passant/promotions.
 */
export function applySanPly(
  squares: SquareGrid,
  rawToken: string,
  turn: PlayerColor,
  epRank: number,
  epFile: number,
  options?: { strict?: boolean },
): SanPlyResult {
  if (typeof rawToken !== 'string') {
    return unappliedResult();
  }

  const strict = options?.strict ?? true;
  const { clean, hasCheck, hasMate } = stripSanAnnotations(rawToken);
  if (!clean) {
    return unappliedResult(hasCheck, hasMate);
  }

  // 1. Castling
  if (clean === 'O-O' || clean === '0-0') {
    const rank = turn === 'white' ? 0 : 7;
    if (strict) {
      const king = squares[rank][4];
      const rook = squares[rank][7];
      if (
        !king ||
        king.type !== 'K' ||
        king.color !== turn ||
        !rook ||
        rook.type !== 'R' ||
        rook.color !== turn ||
        squares[rank][5] !== null ||
        squares[rank][6] !== null
      ) {
        return unappliedResult(hasCheck, hasMate);
      }
    }
    squares[rank][4] = null;
    squares[rank][7] = null;
    squares[rank][6] = { type: 'K', color: turn };
    squares[rank][5] = { type: 'R', color: turn };
    return {
      applied: true,
      from: toAlgebraic(rank, 4),
      to: toAlgebraic(rank, 6),
      nextEpRank: -1,
      nextEpFile: -1,
      castling: 'kingside',
      isEnPassant: false,
      underpromotion: null,
      hasCheck,
      hasMate,
    };
  }

  if (clean === 'O-O-O' || clean === '0-0-0') {
    const rank = turn === 'white' ? 0 : 7;
    if (strict) {
      const king = squares[rank][4];
      const rook = squares[rank][0];
      if (
        !king ||
        king.type !== 'K' ||
        king.color !== turn ||
        !rook ||
        rook.type !== 'R' ||
        rook.color !== turn ||
        squares[rank][1] !== null ||
        squares[rank][2] !== null ||
        squares[rank][3] !== null
      ) {
        return unappliedResult(hasCheck, hasMate);
      }
    }
    squares[rank][4] = null;
    squares[rank][0] = null;
    squares[rank][2] = { type: 'K', color: turn };
    squares[rank][3] = { type: 'R', color: turn };
    return {
      applied: true,
      from: toAlgebraic(rank, 4),
      to: toAlgebraic(rank, 2),
      nextEpRank: -1,
      nextEpFile: -1,
      castling: 'queenside',
      isEnPassant: false,
      underpromotion: null,
      hasCheck,
      hasMate,
    };
  }

  // 2. Optional promotion suffix (=Q, =R, =B, =N)
  let moveBody = clean;
  let promotedType: PieceSymbol | null = null;
  let underpromotion: 'knight' | 'bishop' | 'rook' | null = null;
  const promoMatch = moveBody.match(/=([QRBN])$/);
  if (promoMatch) {
    const promoChar = promoMatch[1];
    if (promoChar === 'N') underpromotion = 'knight';
    else if (promoChar === 'B') underpromotion = 'bishop';
    else if (promoChar === 'R') underpromotion = 'rook';
    promotedType = PIECE_LETTER_TO_SYMBOL[promoChar] ?? 'Q';
    moveBody = moveBody.slice(0, -2);
  }

  const dir = turn === 'white' ? 1 : -1;
  const promoRank = turn === 'white' ? 7 : 0;

  // 3. Pawn push: e.g. "e4", "e8=Q"
  const pawnPushMatch = moveBody.match(/^([a-h])([1-8])$/);
  if (pawnPushMatch) {
    const toFile = fileCharToIndex(pawnPushMatch[1]);
    const toRank = rankCharToIndex(pawnPushMatch[2]);
    if (strict) {
      if ((toRank === promoRank) !== (promotedType !== null)) {
        return unappliedResult(hasCheck, hasMate);
      }
      if (squares[toRank][toFile] !== null) {
        return unappliedResult(hasCheck, hasMate);
      }
    }

    const fromRank1 = toRank - dir;
    const fromRank2 = toRank - 2 * dir;
    let chosenFromRank = -1;
    let nextEpRank = -1;
    let nextEpFile = -1;

    if (isInsideBoard(fromRank1, toFile)) {
      const p1 = squares[fromRank1][toFile];
      if (p1 && p1.color === turn && p1.type === 'P') {
        chosenFromRank = fromRank1;
      }
    }

    if (
      chosenFromRank === -1 &&
      ((turn === 'white' && toRank === 3) || (turn === 'black' && toRank === 4)) &&
      isInsideBoard(fromRank2, toFile) &&
      isInsideBoard(fromRank1, toFile) &&
      (!strict || squares[fromRank1][toFile] === null)
    ) {
      const p2 = squares[fromRank2][toFile];
      if (p2 && p2.color === turn && p2.type === 'P') {
        chosenFromRank = fromRank2;
        nextEpRank = fromRank1;
        nextEpFile = toFile;
      }
    }

    if (chosenFromRank === -1) {
      if (strict) {
        return unappliedResult(hasCheck, hasMate);
      }
      if (isInsideBoard(fromRank1, toFile)) {
        squares[fromRank1][toFile] = null;
      }
    } else {
      squares[chosenFromRank][toFile] = null;
    }

    squares[toRank][toFile] = { type: promotedType ?? 'P', color: turn };
    return {
      applied: true,
      from: chosenFromRank !== -1 ? toAlgebraic(chosenFromRank, toFile) : null,
      to: toAlgebraic(toRank, toFile),
      nextEpRank,
      nextEpFile,
      castling: null,
      isEnPassant: false,
      underpromotion,
      hasCheck,
      hasMate,
    };
  }

  // 4. Pawn capture: e.g. "exd5", "exd6", "exd8=Q" (possible en passant)
  const pawnCapMatch = moveBody.match(/^([a-h])x([a-h])([1-8])$/);
  if (pawnCapMatch) {
    const fromFile = fileCharToIndex(pawnCapMatch[1]);
    const toFile = fileCharToIndex(pawnCapMatch[2]);
    const toRank = rankCharToIndex(pawnCapMatch[3]);
    const fromRank = toRank - dir;

    if (strict) {
      if ((toRank === promoRank) !== (promotedType !== null)) {
        return unappliedResult(hasCheck, hasMate);
      }
      if (Math.abs(fromFile - toFile) !== 1 || !isInsideBoard(fromRank, fromFile)) {
        return unappliedResult(hasCheck, hasMate);
      }
      const movingPawn = squares[fromRank][fromFile];
      if (!movingPawn || movingPawn.color !== turn || movingPawn.type !== 'P') {
        return unappliedResult(hasCheck, hasMate);
      }
    }

    const targetPiece = squares[toRank][toFile];
    const isEnPassant =
      toRank === epRank &&
      toFile === epFile &&
      Math.abs(fromFile - toFile) === 1 &&
      (!strict || targetPiece === null);

    if (isEnPassant) {
      if (strict) {
        const capturedPawn = squares[fromRank][toFile];
        if (!capturedPawn || capturedPawn.color === turn || capturedPawn.type !== 'P') {
          return unappliedResult(hasCheck, hasMate);
        }
      }
      if (isInsideBoard(fromRank, toFile)) {
        squares[fromRank][toFile] = null;
      }
    } else if (strict && (!targetPiece || targetPiece.color === turn)) {
      return unappliedResult(hasCheck, hasMate);
    }

    if (isInsideBoard(fromRank, fromFile)) {
      squares[fromRank][fromFile] = null;
    }
    squares[toRank][toFile] = { type: promotedType ?? 'P', color: turn };

    return {
      applied: true,
      from: isInsideBoard(fromRank, fromFile) ? toAlgebraic(fromRank, fromFile) : null,
      to: toAlgebraic(toRank, toFile),
      nextEpRank: -1,
      nextEpFile: -1,
      castling: null,
      isEnPassant,
      underpromotion,
      hasCheck,
      hasMate,
    };
  }

  // 5. Piece move: e.g. "Nf3", "Rae1", "R1e1", "Qh4xe1", "Nbd2"
  if (strict && promotedType !== null) {
    return unappliedResult(hasCheck, hasMate);
  }

  const pieceMatch = moveBody.match(/^([NBRQK])([a-h])?([1-8])?x?([a-h])([1-8])$/);
  if (!pieceMatch) {
    return unappliedResult(hasCheck, hasMate);
  }

  const pieceType = PIECE_LETTER_TO_SYMBOL[pieceMatch[1]];
  const disambFile = pieceMatch[2] ? fileCharToIndex(pieceMatch[2]) : -1;
  const disambRank = pieceMatch[3] ? rankCharToIndex(pieceMatch[3]) : -1;
  const toFile = fileCharToIndex(pieceMatch[4]);
  const toRank = rankCharToIndex(pieceMatch[5]);

  if (strict) {
    const destPiece = squares[toRank][toFile];
    if (destPiece && destPiece.color === turn) {
      return unappliedResult(hasCheck, hasMate);
    }
  }

  const candidates = findPieceCandidates(
    squares,
    pieceType,
    turn,
    toRank,
    toFile,
    disambFile,
    disambRank,
  );

  if (strict && candidates.length === 0) {
    return unappliedResult(hasCheck, hasMate);
  }

  const movingPiece: BoardPiece = { type: pieceType, color: turn };
  let appliedFrom: string | null = null;
  if (candidates.length > 0) {
    const [fromRank, fromFile] = selectNonPinnedCandidate(
      squares,
      candidates,
      toRank,
      toFile,
      movingPiece,
    );
    squares[fromRank][fromFile] = null;
    appliedFrom = toAlgebraic(fromRank, fromFile);
  }
  squares[toRank][toFile] = movingPiece;

  return {
    applied: true,
    from: appliedFrom,
    to: toAlgebraic(toRank, toFile),
    nextEpRank: -1,
    nextEpFile: -1,
    castling: null,
    isEnPassant: false,
    underpromotion: null,
    hasCheck,
    hasMate,
  };
}
