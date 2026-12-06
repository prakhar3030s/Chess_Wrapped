import type { PlayerColor } from '../types';

export type PieceSymbol = 'P' | 'N' | 'B' | 'R' | 'Q' | 'K';

export interface BoardPiece {
  type: PieceSymbol;
  color: PlayerColor;
}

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

type SquareGrid = (BoardPiece | null)[][];

const PIECE_LETTER_TO_SYMBOL: Record<string, PieceSymbol> = {
  N: 'N',
  B: 'B',
  R: 'R',
  Q: 'Q',
  K: 'K',
};

const ORTHO_DIRS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const DIAG_DIRS: readonly [number, number][] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

const KNIGHT_OFFSETS: readonly [number, number][] = [
  [1, 2],
  [2, 1],
  [2, -1],
  [1, -2],
  [-1, -2],
  [-2, -1],
  [-2, 1],
  [-1, 2],
];

function createInitialSquares(): SquareGrid {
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

function toAlgebraic(rank: number, file: number): string {
  return `${String.fromCharCode(97 + file)}${String.fromCharCode(49 + rank)}`;
}

function fileCharToIndex(ch: string): number {
  return ch.charCodeAt(0) - 97;
}

function rankCharToIndex(ch: string): number {
  return ch.charCodeAt(0) - 49;
}

function isInsideBoard(rank: number, file: number): boolean {
  return rank >= 0 && rank < 8 && file >= 0 && file < 8;
}

function isPathClear(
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

function canPieceReach(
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

function findKingCoords(squares: SquareGrid, color: PlayerColor): [number, number] | null {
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
function isKingInCheck(squares: SquareGrid, color: PlayerColor): boolean {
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

function selectNonPinnedCandidate(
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
    if (typeof rawToken !== 'string') {
      break;
    }

    const trimmed = rawToken.trim();
    if (!trimmed) {
      break;
    }

    const withoutAnnotations = trimmed.replace(/[!?]+$/g, '');
    const hasMateSuffix = withoutAnnotations.endsWith('#');
    const hasCheckSuffix = withoutAnnotations.endsWith('+');
    const clean = trimmed.replace(/[+#!?]+$/g, '');
    if (!clean) {
      break;
    }

    const nextTurn: PlayerColor = turn === 'white' ? 'black' : 'white';
    let appliedFrom: string | null = null;
    let appliedTo: string | null = null;
    let nextEpRank = -1;
    let nextEpFile = -1;

    // 1. Castling
    if (clean === 'O-O' || clean === '0-0') {
      const rank = turn === 'white' ? 0 : 7;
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
        break;
      }
      squares[rank][4] = null;
      squares[rank][7] = null;
      squares[rank][6] = { type: 'K', color: turn };
      squares[rank][5] = { type: 'R', color: turn };
      appliedFrom = toAlgebraic(rank, 4);
      appliedTo = toAlgebraic(rank, 6);
    } else if (clean === 'O-O-O' || clean === '0-0-0') {
      const rank = turn === 'white' ? 0 : 7;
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
        break;
      }
      squares[rank][4] = null;
      squares[rank][0] = null;
      squares[rank][2] = { type: 'K', color: turn };
      squares[rank][3] = { type: 'R', color: turn };
      appliedFrom = toAlgebraic(rank, 4);
      appliedTo = toAlgebraic(rank, 2);
    } else {
      // 2. Optional promotion suffix (=Q, =R, =B, =N)
      let moveBody = clean;
      let promotedType: PieceSymbol | null = null;
      const promoMatch = moveBody.match(/=([QRBN])$/);
      if (promoMatch) {
        promotedType = PIECE_LETTER_TO_SYMBOL[promoMatch[1]] ?? 'Q';
        moveBody = moveBody.slice(0, -2);
      }

      const dir = turn === 'white' ? 1 : -1;
      const promoRank = turn === 'white' ? 7 : 0;

      // 3. Pawn push: e.g. "e4", "e8=Q" (promo already stripped)
      const pawnPushMatch = moveBody.match(/^([a-h])([1-8])$/);
      if (pawnPushMatch) {
        const toFile = fileCharToIndex(pawnPushMatch[1]);
        const toRank = rankCharToIndex(pawnPushMatch[2]);
        if ((toRank === promoRank) !== (promotedType !== null)) {
          break;
        }
        if (squares[toRank][toFile] !== null) {
          break;
        }

        const fromRank1 = toRank - dir;
        const fromRank2 = toRank - 2 * dir;
        let chosenFromRank = -1;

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
          squares[fromRank1][toFile] === null
        ) {
          const p2 = squares[fromRank2][toFile];
          if (p2 && p2.color === turn && p2.type === 'P') {
            chosenFromRank = fromRank2;
            nextEpRank = fromRank1;
            nextEpFile = toFile;
          }
        }

        if (chosenFromRank === -1) {
          break;
        }

        squares[chosenFromRank][toFile] = null;
        squares[toRank][toFile] = { type: promotedType ?? 'P', color: turn };
        appliedFrom = toAlgebraic(chosenFromRank, toFile);
        appliedTo = toAlgebraic(toRank, toFile);
      } else {
        // 4. Pawn capture: e.g. "exd5", "exd6", "exd8=Q" (possible en passant)
        const pawnCapMatch = moveBody.match(/^([a-h])x([a-h])([1-8])$/);
        if (pawnCapMatch) {
          const fromFile = fileCharToIndex(pawnCapMatch[1]);
          const toFile = fileCharToIndex(pawnCapMatch[2]);
          const toRank = rankCharToIndex(pawnCapMatch[3]);
          const fromRank = toRank - dir;

          if ((toRank === promoRank) !== (promotedType !== null)) {
            break;
          }

          if (Math.abs(fromFile - toFile) !== 1 || !isInsideBoard(fromRank, fromFile)) {
            break;
          }

          const movingPawn = squares[fromRank][fromFile];
          if (!movingPawn || movingPawn.color !== turn || movingPawn.type !== 'P') {
            break;
          }

          const targetPiece = squares[toRank][toFile];
          const isEnPassant = toRank === epRank && toFile === epFile && targetPiece === null;
          if (isEnPassant) {
            const capturedPawn = squares[fromRank][toFile];
            if (!capturedPawn || capturedPawn.color === turn || capturedPawn.type !== 'P') {
              break;
            }
            squares[fromRank][toFile] = null;
          } else if (!targetPiece || targetPiece.color === turn) {
            break;
          }

          squares[fromRank][fromFile] = null;
          squares[toRank][toFile] = { type: promotedType ?? 'P', color: turn };
          appliedFrom = toAlgebraic(fromRank, fromFile);
          appliedTo = toAlgebraic(toRank, toFile);
        } else {
          // 5. Piece move (reject if promotion suffix was attached to non-pawn)
          if (promotedType !== null) {
            break;
          }

          const pieceMatch = moveBody.match(/^([NBRQK])([a-h])?([1-8])?x?([a-h])([1-8])$/);
          if (!pieceMatch) {
            break;
          }

          const pieceType = PIECE_LETTER_TO_SYMBOL[pieceMatch[1]];
          const disambFile = pieceMatch[2] ? fileCharToIndex(pieceMatch[2]) : -1;
          const disambRank = pieceMatch[3] ? rankCharToIndex(pieceMatch[3]) : -1;
          const toFile = fileCharToIndex(pieceMatch[4]);
          const toRank = rankCharToIndex(pieceMatch[5]);

          const destPiece = squares[toRank][toFile];
          if (destPiece && destPiece.color === turn) {
            break;
          }

          const candidates: [number, number][] = [];
          for (let r = 0; r < 8; r++) {
            if (disambRank !== -1 && r !== disambRank) continue;
            for (let f = 0; f < 8; f++) {
              if (disambFile !== -1 && f !== disambFile) continue;
              const p = squares[r][f];
              if (!p || p.color !== turn || p.type !== pieceType) continue;
              if (canPieceReach(squares, pieceType, r, f, toRank, toFile)) {
                candidates.push([r, f]);
              }
            }
          }

          if (candidates.length === 0) {
            break;
          }

          const movingPiece: BoardPiece = { type: pieceType, color: turn };
          const [fromRank, fromFile] = selectNonPinnedCandidate(
            squares,
            candidates,
            toRank,
            toFile,
            movingPiece,
          );

          squares[fromRank][fromFile] = null;
          squares[toRank][toFile] = movingPiece;
          appliedFrom = toAlgebraic(fromRank, fromFile);
          appliedTo = toAlgebraic(toRank, toFile);
        }
      }
    }

    epRank = nextEpRank;
    epFile = nextEpFile;
    pliesApplied++;
    lastMove = appliedFrom && appliedTo ? { from: appliedFrom, to: appliedTo } : lastMove;
    isCheckmate = hasMateSuffix;
    checkedColor = isKingInCheck(squares, nextTurn)
      ? nextTurn
      : hasMateSuffix || hasCheckSuffix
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
