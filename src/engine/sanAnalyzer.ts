import type { NormalizedGame, PlayerColor, ViralCounters } from '../types/index.js';
import { applySanPly, createInitialSquares } from './chessBoardCore.js';

export interface SanGameAnalysis {
  enPassantCount: number;
  castling: 'kingside' | 'queenside' | 'none';
  underpromotions: {
    knight: number;
    bishop: number;
    rook: number;
  };
}

/**
 * Analyzes cleaned SAN moves in ply order for a single game from `myColor`'s perspective.
 * Uses the shared chess board core tracker to detect En Passant, castling, and underpromotions.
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

  const squares = createInitialSquares();
  let epRank = -1;
  let epFile = -1;

  for (let ply = 0; ply < sanMoves.length; ply++) {
    const rawToken = sanMoves[ply];
    if (typeof rawToken !== 'string') {
      epRank = -1;
      epFile = -1;
      continue;
    }

    const turnColor: PlayerColor = ply % 2 === 0 ? 'white' : 'black';
    const isMine = turnColor === myColor;

    try {
      const res = applySanPly(squares, rawToken, turnColor, epRank, epFile, { strict: false });
      if (!res.applied) {
        epRank = -1;
        epFile = -1;
        continue;
      }

      if (isMine) {
        if (res.castling && castling === 'none') {
          castling = res.castling;
        }
        if (res.isEnPassant) {
          enPassantCount++;
        }
        if (res.underpromotion === 'knight') {
          underpromotions.knight++;
        } else if (res.underpromotion === 'bishop') {
          underpromotions.bishop++;
        } else if (res.underpromotion === 'rook') {
          underpromotions.rook++;
        }
      }

      epRank = res.nextEpRank;
      epFile = res.nextEpFile;
    } catch {
      epRank = -1;
      epFile = -1;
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
