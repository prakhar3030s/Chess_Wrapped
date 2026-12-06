import type { NormalizedGame, PlayerColor, ViralCounters } from '../types';

export interface SanGameAnalysis {
  enPassantCount: number;
  castling: 'kingside' | 'queenside' | 'none';
  underpromotions: {
    knight: number;
    bishop: number;
    rook: number;
  };
}

const EMPTY = 0;
const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;

const PIECE_LETTER_TO_TYPE: Record<string, number> = {
  N: KNIGHT,
  B: BISHOP,
  R: ROOK,
  Q: QUEEN,
  K: KING,
};

function encodePiece(type: number, color: PlayerColor): number {
  return color === 'white' ? type : type + 6;
}

function createInitialBoard(): Uint8Array {
  const board = new Uint8Array(64);
  const backRank = [ROOK, KNIGHT, BISHOP, QUEEN, KING, BISHOP, KNIGHT, ROOK];
  for (let f = 0; f < 8; f++) {
    board[f] = encodePiece(backRank[f], 'white');
    board[8 + f] = encodePiece(PAWN, 'white');
    board[48 + f] = encodePiece(PAWN, 'black');
    board[56 + f] = encodePiece(backRank[f], 'black');
  }
  return board;
}

function fileCharToIndex(ch: string): number {
  return ch.charCodeAt(0) - 97; // 'a' -> 0
}

function rankCharToIndex(ch: string): number {
  return ch.charCodeAt(0) - 49; // '1' -> 0
}

function isPathClear(board: Uint8Array, fromSq: number, toSq: number): boolean {
  const fromFile = fromSq & 7;
  const fromRank = fromSq >> 3;
  const toFile = toSq & 7;
  const toRank = toSq >> 3;

  const stepFile = Math.sign(toFile - fromFile);
  const stepRank = Math.sign(toRank - fromRank);

  let f = fromFile + stepFile;
  let r = fromRank + stepRank;
  while (f !== toFile || r !== toRank) {
    if (board[r * 8 + f] !== EMPTY) {
      return false;
    }
    f += stepFile;
    r += stepRank;
  }
  return true;
}

function canPieceReach(board: Uint8Array, type: number, fromSq: number, toSq: number): boolean {
  if (fromSq === toSq) return false;
  const df = Math.abs((toSq & 7) - (fromSq & 7));
  const dr = Math.abs((toSq >> 3) - (fromSq >> 3));

  switch (type) {
    case KNIGHT:
      return (df === 1 && dr === 2) || (df === 2 && dr === 1);
    case BISHOP:
      return df === dr && df > 0 && isPathClear(board, fromSq, toSq);
    case ROOK:
      return (df === 0 || dr === 0) && df + dr > 0 && isPathClear(board, fromSq, toSq);
    case QUEEN:
      return (
        ((df === dr && df > 0) || df === 0 || dr === 0) &&
        df + dr > 0 &&
        isPathClear(board, fromSq, toSq)
      );
    case KING:
      return df <= 1 && dr <= 1 && df + dr > 0;
    default:
      return false;
  }
}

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

function isKingInSliderCheck(board: Uint8Array, color: PlayerColor): boolean {
  const kingCode = encodePiece(KING, color);
  let kingSq = -1;
  for (let sq = 0; sq < 64; sq++) {
    if (board[sq] === kingCode) {
      kingSq = sq;
      break;
    }
  }
  if (kingSq === -1) return false;

  const oppColor: PlayerColor = color === 'white' ? 'black' : 'white';
  const oppRook = encodePiece(ROOK, oppColor);
  const oppBishop = encodePiece(BISHOP, oppColor);
  const oppQueen = encodePiece(QUEEN, oppColor);

  const kf = kingSq & 7;
  const kr = kingSq >> 3;

  for (const [df, dr] of ORTHO_DIRS) {
    let f = kf + df;
    let r = kr + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const piece = board[r * 8 + f];
      if (piece !== EMPTY) {
        if (piece === oppRook || piece === oppQueen) return true;
        break;
      }
      f += df;
      r += dr;
    }
  }

  for (const [df, dr] of DIAG_DIRS) {
    let f = kf + df;
    let r = kr + dr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const piece = board[r * 8 + f];
      if (piece !== EMPTY) {
        if (piece === oppBishop || piece === oppQueen) return true;
        break;
      }
      f += df;
      r += dr;
    }
  }

  return false;
}

function selectNonPinnedCandidate(
  board: Uint8Array,
  candidates: number[],
  toSq: number,
  pieceCode: number,
  color: PlayerColor,
): number {
  if (candidates.length === 1) return candidates[0];

  const prevTarget = board[toSq];
  for (const cand of candidates) {
    board[cand] = EMPTY;
    board[toSq] = pieceCode;
    const inCheck = isKingInSliderCheck(board, color);
    board[cand] = pieceCode;
    board[toSq] = prevTarget;
    if (!inCheck) {
      return cand;
    }
  }

  return candidates[0];
}

function stripSanSuffixes(token: string): string {
  return token.trim().replace(/[+#!?]+$/g, '');
}

/**
 * Analyzes cleaned SAN moves in ply order for a single game from `myColor`'s perspective.
 * Uses a lightweight Uint8Array(64) board tracker to detect En Passant, castling, and underpromotions.
 * Never throws on malformed or variant SAN tokens.
 */
export function analyzeSanMoves(sanMoves: string[], myColor: PlayerColor): SanGameAnalysis {
  let enPassantCount = 0;
  let castling: 'kingside' | 'queenside' | 'none' = 'none';
  const underpromotions = {
    knight: 0,
    bishop: 0,
    rook: 0,
  };

  if (!Array.isArray(sanMoves) || sanMoves.length === 0) {
    return { enPassantCount, castling, underpromotions };
  }

  const board = createInitialBoard();
  let epSquare = -1;

  for (let ply = 0; ply < sanMoves.length; ply++) {
    const rawToken = sanMoves[ply];
    if (typeof rawToken !== 'string') {
      epSquare = -1;
      continue;
    }

    const turnColor: PlayerColor = ply % 2 === 0 ? 'white' : 'black';
    const isMine = turnColor === myColor;

    try {
      const clean = stripSanSuffixes(rawToken);
      if (!clean) {
        epSquare = -1;
        continue;
      }

      // Castling
      if (clean === 'O-O' || clean === '0-0') {
        if (turnColor === 'white') {
          board[4] = EMPTY;
          board[7] = EMPTY;
          board[6] = encodePiece(KING, 'white');
          board[5] = encodePiece(ROOK, 'white');
        } else {
          board[60] = EMPTY;
          board[63] = EMPTY;
          board[62] = encodePiece(KING, 'black');
          board[61] = encodePiece(ROOK, 'black');
        }
        if (isMine && castling === 'none') {
          castling = 'kingside';
        }
        epSquare = -1;
        continue;
      }

      if (clean === 'O-O-O' || clean === '0-0-0') {
        if (turnColor === 'white') {
          board[4] = EMPTY;
          board[0] = EMPTY;
          board[2] = encodePiece(KING, 'white');
          board[3] = encodePiece(ROOK, 'white');
        } else {
          board[60] = EMPTY;
          board[56] = EMPTY;
          board[58] = encodePiece(KING, 'black');
          board[59] = encodePiece(ROOK, 'black');
        }
        if (isMine && castling === 'none') {
          castling = 'queenside';
        }
        epSquare = -1;
        continue;
      }

      // Check promotion suffix (=Q, =R, =B, =N)
      let moveBody = clean;
      let promotedType = 0;
      const promoMatch = moveBody.match(/=([QRBN])$/);
      if (promoMatch) {
        const promoChar = promoMatch[1];
        if (isMine) {
          if (promoChar === 'N') underpromotions.knight++;
          else if (promoChar === 'B') underpromotions.bishop++;
          else if (promoChar === 'R') underpromotions.rook++;
        }
        promotedType = PIECE_LETTER_TO_TYPE[promoChar] ?? QUEEN;
        moveBody = moveBody.slice(0, -2);
      }

      const myPawn = encodePiece(PAWN, turnColor);
      const dir = turnColor === 'white' ? 1 : -1;

      // Pawn push: e.g. "e4", "e8"
      const pawnPushMatch = moveBody.match(/^([a-h])([1-8])$/);
      if (pawnPushMatch) {
        const toFile = fileCharToIndex(pawnPushMatch[1]);
        const toRank = rankCharToIndex(pawnPushMatch[2]);
        const toSq = toRank * 8 + toFile;
        const fromRank1 = toRank - dir;
        const fromRank2 = toRank - 2 * dir;

        let nextEp = -1;
        if (fromRank1 >= 0 && fromRank1 < 8 && board[fromRank1 * 8 + toFile] === myPawn) {
          board[fromRank1 * 8 + toFile] = EMPTY;
        } else if (
          ((turnColor === 'white' && toRank === 3) || (turnColor === 'black' && toRank === 4)) &&
          fromRank2 >= 0 &&
          fromRank2 < 8 &&
          board[fromRank2 * 8 + toFile] === myPawn
        ) {
          board[fromRank2 * 8 + toFile] = EMPTY;
          nextEp = fromRank1 * 8 + toFile;
        } else if (fromRank1 >= 0 && fromRank1 < 8) {
          // Fallback if board got slightly out of sync earlier
          board[fromRank1 * 8 + toFile] = EMPTY;
        }

        board[toSq] = encodePiece(promotedType || PAWN, turnColor);
        epSquare = nextEp;
        continue;
      }

      // Pawn capture: e.g. "exd5", "exd6" (possible EP)
      const pawnCapMatch = moveBody.match(/^([a-h])x([a-h])([1-8])$/);
      if (pawnCapMatch) {
        const fromFile = fileCharToIndex(pawnCapMatch[1]);
        const toFile = fileCharToIndex(pawnCapMatch[2]);
        const toRank = rankCharToIndex(pawnCapMatch[3]);
        const toSq = toRank * 8 + toFile;
        const fromRank = toRank - dir;

        if (fromRank >= 0 && fromRank < 8) {
          const fromSq = fromRank * 8 + fromFile;
          board[fromSq] = EMPTY;
        }

        if (toSq === epSquare && Math.abs(fromFile - toFile) === 1) {
          if (isMine) {
            enPassantCount++;
          }
          const capturedPawnSq = (toRank - dir) * 8 + toFile;
          if (capturedPawnSq >= 0 && capturedPawnSq < 64) {
            board[capturedPawnSq] = EMPTY;
          }
        }

        board[toSq] = encodePiece(promotedType || PAWN, turnColor);
        epSquare = -1;
        continue;
      }

      // Piece move: e.g. "Nf3", "Rae1", "R1e1", "Qh4xe1", "Nbd2"
      const pieceMatch = moveBody.match(/^([NBRQK])([a-h])?([1-8])?x?([a-h])([1-8])$/);
      if (pieceMatch) {
        const type = PIECE_LETTER_TO_TYPE[pieceMatch[1]];
        const disambFile = pieceMatch[2] ? fileCharToIndex(pieceMatch[2]) : -1;
        const disambRank = pieceMatch[3] ? rankCharToIndex(pieceMatch[3]) : -1;
        const toFile = fileCharToIndex(pieceMatch[4]);
        const toRank = rankCharToIndex(pieceMatch[5]);
        const toSq = toRank * 8 + toFile;
        const pieceCode = encodePiece(type, turnColor);

        const candidates: number[] = [];
        for (let sq = 0; sq < 64; sq++) {
          if (board[sq] !== pieceCode) continue;
          if (disambFile !== -1 && (sq & 7) !== disambFile) continue;
          if (disambRank !== -1 && sq >> 3 !== disambRank) continue;
          if (canPieceReach(board, type, sq, toSq)) {
            candidates.push(sq);
          }
        }

        if (candidates.length > 0) {
          const chosen = selectNonPinnedCandidate(board, candidates, toSq, pieceCode, turnColor);
          board[chosen] = EMPTY;
        }
        board[toSq] = pieceCode;
        epSquare = -1;
        continue;
      }

      // Malformed / variant / unrecognized token: reset epSquare safely without throwing
      epSquare = -1;
    } catch {
      epSquare = -1;
    }
  }

  return {
    enPassantCount,
    castling,
    underpromotions,
  };
}

export function analyzeGameSan(game: NormalizedGame): ReturnType<typeof analyzeSanMoves> {
  return analyzeSanMoves(game.sanMoves, game.myColor);
}

export function aggregateViralCounters(games: NormalizedGame[]): ViralCounters {
  let enPassantCount = 0;
  let kingside = 0;
  let queenside = 0;
  let uncastled = 0;
  let knight = 0;
  let bishop = 0;
  let rook = 0;

  for (const game of games) {
    const res = analyzeGameSan(game);
    enPassantCount += res.enPassantCount;
    if (res.castling === 'kingside') kingside++;
    else if (res.castling === 'queenside') queenside++;
    else uncastled++;

    knight += res.underpromotions.knight;
    bishop += res.underpromotions.bishop;
    rook += res.underpromotions.rook;
  }

  const totalGames = games.length;
  const castledRate =
    totalGames > 0 ? Number((((kingside + queenside) / totalGames) * 100).toFixed(1)) : 0;

  return {
    enPassantCount,
    castling: {
      kingside,
      queenside,
      uncastled,
      castledRate,
    },
    underpromotions: {
      total: knight + bishop + rook,
      knight,
      bishop,
      rook,
    },
  };
}
