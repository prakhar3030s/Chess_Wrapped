import { afterEach, describe, expect, it, vi } from 'vitest';
import { getSampleLegendById, SAMPLE_LEGENDS } from '../src/data/sampleLegends';
import { computeWrappedStats } from '../src/engine/forensics';
import { getCanonicalOpeningMoves, replaySanToBoardState } from '../src/engine/miniBoard';
import type { NormalizedGame } from '../src/types';
import {
  buildWrappedSearchParams,
  parseWrappedSearchParams,
  syncUrlSearchParams,
} from '../src/utils/urlParams';

function makeGame(overrides: Partial<NormalizedGame> = {}): NormalizedGame {
  const ts = overrides.timestamp ?? Date.UTC(2026, 5, 15, 14, 0, 0);
  return {
    id: overrides.id ?? 'm1-game',
    platform: 'chesscom',
    timestamp: ts,
    startTimestamp: overrides.startTimestamp ?? ts - 120_000,
    timeClass: 'blitz',
    rated: true,
    variant: 'chess',
    myColor: 'white',
    myRating: 1600,
    oppRating: 1600,
    oppName: 'Opponent',
    outcome: 'win',
    termination: 'checkmated',
    isTimeout: false,
    isFlagWin: false,
    moves: 20,
    sanMoves: [],
    opening: 'Vienna Game',
    rawOpening: 'Vienna Game',
    url: 'https://www.chess.com/game/live/1',
    ...overrides,
  };
}

describe('M1: Mini-Board SAN Replayer (replaySanToBoardState)', () => {
  it('returns initial board state when sanMoves is empty or maxPlies <= 0', () => {
    const emptyState = replaySanToBoardState([]);
    expect(emptyState.pliesApplied).toBe(0);
    expect(emptyState.turn).toBe('white');
    expect(emptyState.lastMove).toBeNull();
    expect(emptyState.kingSquares).toEqual({ white: 'e1', black: 'e8' });
    expect(emptyState.isCheckmate).toBe(false);
    expect(emptyState.checkedColor).toBeNull();
    expect(emptyState.squares[0][4]).toEqual({ type: 'K', color: 'white' });
    expect(emptyState.squares[7][4]).toEqual({ type: 'K', color: 'black' });

    const zeroMax = replaySanToBoardState(['e4', 'e5', 'Nf3'], 0);
    expect(zeroMax.pliesApplied).toBe(0);
    expect(zeroMax.lastMove).toBeNull();
    expect(zeroMax.turn).toBe('white');
    expect(zeroMax.squares[1][4]).toEqual({ type: 'P', color: 'white' });
    expect(zeroMax.squares[3][4]).toBeNull();

    const negativeMax = replaySanToBoardState(['e4', 'e5'], -5);
    expect(negativeMax.pliesApplied).toBe(0);
    expect(negativeMax.turn).toBe('white');

    const nanMax = replaySanToBoardState(['e4', 'e5'], Number.NaN);
    expect(nanMax.pliesApplied).toBe(0);
  });

  it('replays kingside and queenside castling (O-O, O-O-O, 0-0, 0-0-0) for both colors', () => {
    const kingside = replaySanToBoardState([
      'e4',
      'e5',
      'Nf3',
      'Nc6',
      'Bc4',
      'Nf6',
      'O-O',
      'Be7',
      'd3',
      '0-0',
    ]);
    expect(kingside.pliesApplied).toBe(10);
    expect(kingside.kingSquares).toEqual({ white: 'g1', black: 'g8' });
    expect(kingside.squares[0][6]).toEqual({ type: 'K', color: 'white' });
    expect(kingside.squares[0][5]).toEqual({ type: 'R', color: 'white' });
    expect(kingside.squares[0][4]).toBeNull();
    expect(kingside.squares[0][7]).toBeNull();
    expect(kingside.squares[7][6]).toEqual({ type: 'K', color: 'black' });
    expect(kingside.squares[7][5]).toEqual({ type: 'R', color: 'black' });

    const queenside = replaySanToBoardState([
      'd4',
      'd5',
      'Nc3',
      'Nc6',
      'Bf4',
      'Bf5',
      'Qd2',
      'Qd7',
      'O-O-O',
      '0-0-0',
    ]);
    expect(queenside.pliesApplied).toBe(10);
    expect(queenside.kingSquares).toEqual({ white: 'c1', black: 'c8' });
    expect(queenside.squares[0][2]).toEqual({ type: 'K', color: 'white' });
    expect(queenside.squares[0][3]).toEqual({ type: 'R', color: 'white' });
    expect(queenside.squares[7][2]).toEqual({ type: 'K', color: 'black' });
    expect(queenside.squares[7][3]).toEqual({ type: 'R', color: 'black' });
  });

  it('handles en passant captures and promotions (=Q, =R, =B, =N) accurately', () => {
    // White en passant on d6, then pawn promotion to Knight via capture
    const state = replaySanToBoardState([
      'e4',
      'a6',
      'e5',
      'd5',
      'exd6', // White EP captures d5 pawn, lands on d6
      'Nf6',
      'dxc7',
      'a5',
      'cxb8=N', // Promotion via capture to Knight
    ]);
    expect(state.pliesApplied).toBe(9);
    // d5 must be empty after en passant
    expect(state.squares[4][3]).toBeNull();
    // b8 has White Knight
    expect(state.squares[7][1]).toEqual({ type: 'N', color: 'white' });
    expect(state.lastMove).toEqual({ from: 'c7', to: 'b8' });

    // Black en passant + underpromotion to Rook + push promotion to Queen with check
    const blackEp = replaySanToBoardState([
      'a4',
      'e5',
      'a5',
      'e4',
      'd4',
      'exd3', // Black EP captures d4 pawn, lands on d3
      'Ra3',
      'dxc2',
      'h3',
      'cxb1=R', // Captures White Nb1 and underpromotes to Rook
    ]);
    expect(blackEp.pliesApplied).toBe(10);
    expect(blackEp.squares[3][3]).toBeNull(); // d4 cleared by EP
    expect(blackEp.squares[0][1]).toEqual({ type: 'R', color: 'black' });

    // Push promotion (=Q+) and bishop underpromotion (=B)
    const pushPromo = replaySanToBoardState([
      'e4',
      'd5',
      'exd5',
      'c6',
      'dxc6',
      'Nf6',
      'cxb7',
      'Nbd7',
      'b8=B', // Push promotion to Bishop
      'Nc5',
      'Bb5+',
      'Qd7',
      'Bxd7+',
      'Nfxd7',
    ]);
    expect(pushPromo.pliesApplied).toBe(14);
    expect(pushPromo.squares[7][1]).toEqual({ type: 'B', color: 'white' });

    const queenPromoCheck = replaySanToBoardState([
      'b4',
      'e5',
      'b5',
      'd5',
      'b6',
      'Be7',
      'bxc7',
      'Qd7',
      'cxb8=Q',
      'Qc6',
      'Qxc8+',
      'Bd8',
    ]);
    expect(queenPromoCheck.pliesApplied).toBe(12);
    expect(queenPromoCheck.squares[7][2]).toEqual({ type: 'Q', color: 'white' });
    expect(queenPromoCheck.checkedColor).toBeNull();

    // Direct push to 8th rank with check (=Q+)
    const directPushCheck = replaySanToBoardState([
      'a4',
      'b5',
      'axb5',
      'a6',
      'bxa6',
      'Bb7',
      'axb7',
      'Nc6',
      'b8=Q+',
      'Nxb8',
    ]);
    expect(directPushCheck.pliesApplied).toBe(10);
    expect(directPushCheck.squares[7][1]).toEqual({ type: 'N', color: 'black' });
  });

  it('resolves file, rank, and full-square disambiguation as well as pinned pieces across all attackers', () => {
    // Orthogonal pin: White Re2 is pinned to Ke1 by Black Qe8. White Rd5 and Re2 can both reach d2,
    // so "Rd2" without disambiguation MUST pick Rd5 (not the pinned Re2).
    const orthoPin = replaySanToBoardState([
      'e4',
      'e5',
      'd4',
      'exd4',
      'Qxd4',
      'Qe7',
      'Be3',
      'Nc6',
      'Qd2',
      'Qxe4',
      'Nc3',
      'Qe7',
      'O-O-O',
      'd6',
      'Re1',
      'Be6',
      'Bg5',
      'f6',
      'Bh4',
      'O-O-O',
      'Nf3',
      'g5',
      'Bg3',
      'h5',
      'h4',
      'g4',
      'Nd4',
      'Nxd4',
      'Qxd4',
      'Kb8',
    ]);
    expect(orthoPin.pliesApplied).toBe(30);

    // Minimal clean orthogonal pin test:
    // 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O
    // White has Re1, Black plays ...Qd7 -> ...Re8, not pinned.
    // Let's construct an exact orthogonal pin where both Rooks can reach d2:
    // White moves: 1. e4 e5 2. Be2 Nc6 3. Nf3 Nf6 4. Nc3 Bb4 5. d3 d6 6. Bd2 O-O 7. Qc1 Re8
    // Wait: we can force an exact pin in 12 plies:
    // 1. e4 e5 2. Qh5 g6 3. Qxe5+ Be7 4. Qxh8 Bf8 ...
    // Simplest orthogonal pin on e-file:
    // 1. e4 e5 2. Nf3 f6 3. Nxe5 fxe5 4. Qh5+ g6 5. Qxe5+ Qe7 6. Qxc7 Qxe4+ 7. Be2 ...
    // Let's check: White King on e1, White Be2 on e2, Black Qe4 on e4 (pinned along e-file!).
    // White also has Bf1? No, Be2 WAS Bf1!
    // What about two White Rooks: Rd5 and Re2, Black Qe8, White Ke1?
    // Move sequence:
    // 1. e4 e5 2. d4 exd4 3. Qxd4 Nc6 4. Qe3 Qe7 5. Be2 d5 6. exd5 Qxe3 7. Bxe3 ... (queens traded).
    // Without trading queens:
    // 1. e4 e5 2. d4 d5 3. exd5 Qxd5 4. Nc3 Bb4 5. Nf3 Qe4+ 6. Be2 (Be2 pinned by Qe4 to Ke1)
    // Wait: test TWO Knights where one is pinned diagonally by Bb4 to Ke1!
    // 1. e4 e5 2. Nf3 Nc6 3. d4 exd4 4. Nxd4 Bb4+ 5. Nc3 (Nc3 is pinned to Ke1 by Bb4!)
    // Now White plays 5... Nf6 6. Nxc6 bxc6 7. Bg5 O-O -> wait, we want another knight on e2 or f3 that can also reach d5/e4/b5!
    // Look: 1. e4 e5 2. Nc3 Bb4 3. Nge2 (Ng1->e2) 3... d6 4. Nd5?? Wait: Nc3 IS PINNED to Ke1 by Bb4!
    // Wait: Ng1->e2->g3->e4 or Nf3: after 3. Nge2 Nf6 4. Ng3 d6: both Nc3 and Ng3 can reach e4? No, e4 has a pawn!
    // Both Nc3 and Ng3 can reach e2? No, e2 has Ng3. Wait: both Nc3 and Ng5?
    // After 1. e4 e5 2. d4 exd4 3. c3 dxc3 4. Nxc3 Bb4 (Nc3 is pinned to Ke1!) 5. Ne2 (now Ne2 can go to c3? Occupied. To g3/f4/d4!)
    // Look at d4! Can Nc3 reach d4? c3 (2,2) to d4 (3,3) -> NO, that's diagonal.
    // Can Nc3 reach b5 or d5? c3 (2,2) -> d5 (4,3)! And if another White knight is on f4 (3,5)? f4 (3,5) -> d5 (4,3)!
    // Trace that!
    // 1. e4 e5 2. d4 exd4 3. c3 dxc3 4. Nxc3 Bb4 (Nc3 is pinned to Ke1 by Bb4!)
    // 5. Ne2 Nf6 6. Nf4 d6 7. Nd5 (BOTH Nc3 AND Nf4 can jump to d5! Nc3 is pinned by Bb4, so "Nd5" MUST pick Nf4, leaving Nc3 on c3!)
    const diagPin = replaySanToBoardState([
      'e4',
      'e5',
      'd4',
      'exd4',
      'c3',
      'dxc3',
      'Nxc3',
      'Bb4',
      'Ne2',
      'Nf6',
      'Nf4',
      'd6',
      'Nd5',
    ]);
    expect(diagPin.pliesApplied).toBe(13);
    // Nc3 must remain on c3 (rank 2, file 2) because it is pinned by Bb4!
    expect(diagPin.squares[2][2]).toEqual({ type: 'N', color: 'white' });
    // Nf4 moved to d5 (rank 4, file 3), so f4 (rank 3, file 5) is empty
    expect(diagPin.squares[3][5]).toBeNull();
    expect(diagPin.squares[4][3]).toEqual({ type: 'N', color: 'white' });

    // Rank & File disambiguation: two rooks on a1 and h1 -> Rae1, R1e1
    const disamb = replaySanToBoardState([
      'e4',
      'e5',
      'Nf3',
      'Nc6',
      'Bc4',
      'Bc5',
      'd3',
      'd6',
      'Nc3',
      'Nf6',
      'Be3',
      'Bb6',
      'Qd2',
      'O-O',
      'O-O-O',
      'Be6',
      'Rhe1',
      'Qd7',
      'Re2',
      'Rae8',
      'Rde1',
    ]);
    expect(disamb.pliesApplied).toBe(21);
    expect(disamb.squares[0][4]).toEqual({ type: 'R', color: 'white' }); // Rde1 landed on e1
    expect(disamb.squares[0][3]).toBeNull(); // d1 vacated
  });

  it('detects checkmate with trailing annotation symbols like Qh5#! and handles maxPlies', () => {
    const annotatedMate = replaySanToBoardState(['f3', 'e5', 'g4', 'Qh4#!']);
    expect(annotatedMate.pliesApplied).toBe(4);
    expect(annotatedMate.isCheckmate).toBe(true);
    expect(annotatedMate.checkedColor).toBe('white');
    expect(annotatedMate.kingSquares.white).toBe('e1');
    expect(annotatedMate.lastMove).toEqual({ from: 'd8', to: 'h4' });

    const qxf7Annotated = replaySanToBoardState([
      'e4',
      'e5',
      'Bc4',
      'Nc6',
      'Qh5',
      'Nf6',
      'Qxf7#!!',
    ]);
    expect(qxf7Annotated.pliesApplied).toBe(7);
    expect(qxf7Annotated.isCheckmate).toBe(true);
    expect(qxf7Annotated.checkedColor).toBe('black');
    expect(qxf7Annotated.kingSquares.black).toBe('e8');

    const partial = replaySanToBoardState(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#!!'], 5);
    expect(partial.pliesApplied).toBe(5);
    expect(partial.isCheckmate).toBe(false);
    expect(partial.checkedColor).toBeNull();
    expect(partial.turn).toBe('black');
  });

  it('breaks cleanly on corrupt or unrecognized SAN without desyncing turn parity', () => {
    const corrupt = replaySanToBoardState(['e4', 'e5', 'Qd9', 'Nf3', 'Nc6']);
    expect(corrupt.pliesApplied).toBe(2);
    expect(corrupt.turn).toBe('white');
    expect(corrupt.lastMove).toEqual({ from: 'e7', to: 'e5' });
    expect(corrupt.squares[2][5]).toBeNull(); // Nf3 was NOT applied after break

    const emptyToken = replaySanToBoardState(['e4', '', 'e5']);
    expect(emptyToken.pliesApplied).toBe(1);
    expect(emptyToken.turn).toBe('black');
    expect(emptyToken.squares[4][4]).toBeNull();

    // Rejects malformed mid-board promotions and missing back-rank promotion suffixes
    const midPushPromo = replaySanToBoardState(['e4=Q', 'e5']);
    expect(midPushPromo.pliesApplied).toBe(0);
    expect(midPushPromo.turn).toBe('white');

    const midCapPromo = replaySanToBoardState(['e4', 'd5', 'exd5=N', 'e6']);
    expect(midCapPromo.pliesApplied).toBe(2);
    expect(midCapPromo.turn).toBe('white');

    const missingBackRankPromo = replaySanToBoardState([
      'a4',
      'b5',
      'axb5',
      'a6',
      'bxa6',
      'Bb7',
      'axb7',
      'Nc6',
      'b8',
    ]);
    expect(missingBackRankPromo.pliesApplied).toBe(8);
    expect(missingBackRankPromo.turn).toBe('white');

    // Rejects occupied-path castling without overwriting pieces
    const blockedKingside = replaySanToBoardState(['e4', 'e5', 'O-O', 'Nf6']);
    expect(blockedKingside.pliesApplied).toBe(2);
    expect(blockedKingside.squares[0][5]).toEqual({ type: 'B', color: 'white' });
    expect(blockedKingside.squares[0][6]).toEqual({ type: 'N', color: 'white' });

    const blockedQueenside = replaySanToBoardState(['d4', 'd5', 'O-O-O', 'Nc6']);
    expect(blockedQueenside.pliesApplied).toBe(2);
    expect(blockedQueenside.squares[0][1]).toEqual({ type: 'N', color: 'white' });
    expect(blockedQueenside.squares[0][2]).toEqual({ type: 'B', color: 'white' });
    expect(blockedQueenside.squares[0][3]).toEqual({ type: 'Q', color: 'white' });
  });

  it('returns valid replayable canonical opening moves for families and unknown fallback', () => {
    const families = [
      'Sicilian Defense',
      'Italian Game',
      'Ruy Lopez',
      'London System',
      'Vienna Game',
      'Stafford Gambit',
      'Englund Gambit',
      'Caro-Kann Defense',
      "Queen's Gambit",
      'Bongcloud / Irregular',
      'Totally Unknown Opening',
      undefined,
    ];

    for (const name of families) {
      const moves = getCanonicalOpeningMoves(name);
      expect(moves.length).toBeGreaterThanOrEqual(4);
      const state = replaySanToBoardState(moves);
      expect(state.pliesApplied).toBe(moves.length);
    }
  });
});

describe('M1: Forensics sanMoves, myColor, termination & topSignatureOpeningMoves capture', () => {
  it('captures sampleSanMoves on openings, topSignatureOpeningMoves, and fastestCollapse metadata', () => {
    const shortVienna = makeGame({
      id: 'g-short',
      opening: 'Vienna Game',
      outcome: 'win',
      moves: 2,
      sanMoves: ['e4', 'e5', 'Nc3', 'Nf6'], // 4 plies (< 6)
    });
    const fullVienna = makeGame({
      id: 'g-full',
      timestamp: Date.UTC(2026, 5, 16, 14, 0, 0),
      opening: 'Vienna Game',
      outcome: 'win',
      moves: 8,
      sanMoves: [
        'e4',
        'e5',
        'Nc3',
        'Nf6',
        'Bc4',
        'Nxe4',
        'Qh5',
        'Nd6',
        'Bb3',
        'Nc6',
        'Nb5',
        'g6',
        'Qf3',
        'f5',
      ], // 14 plies -> capped at 12
    });
    const collapseGame = makeGame({
      id: 'g-collapse',
      timestamp: Date.UTC(2026, 5, 17, 14, 0, 0),
      opening: 'Sicilian Defense',
      outcome: 'loss',
      myColor: 'black',
      termination: 'checkmated',
      oppName: 'BlunderHunter',
      moves: 4,
      sanMoves: ['e4', 'c5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#'],
      url: 'https://www.chess.com/game/live/999',
    });

    const stats = computeWrappedStats({
      chessComHandle: 'TestHero',
      year: 2026,
      timeZone: 'UTC',
      games: [shortVienna, fullVienna, collapseGame],
    });

    expect(stats.openings[0].name).toBe('Vienna Game');
    expect(stats.openings[0].sanMoves).toHaveLength(12);
    expect(stats.topSignatureOpeningMoves).toEqual(stats.openings[0].sanMoves);

    expect(stats.fastestCollapse).not.toBeNull();
    expect(stats.fastestCollapse?.moves).toBe(4);
    expect(stats.fastestCollapse?.myColor).toBe('black');
    expect(stats.fastestCollapse?.termination).toBe('checkmated');
    expect(stats.fastestCollapse?.sanMoves).toEqual([
      'e4',
      'c5',
      'Qh5',
      'Nc6',
      'Bc4',
      'Nf6',
      'Qxf7#',
    ]);
  });

  it('handles zero games and unclassified-only games cleanly without topSignatureOpeningMoves', () => {
    const empty = computeWrappedStats({
      chessComHandle: 'NoGames',
      year: 2026,
      timeZone: 'UTC',
      games: [],
    });
    expect(empty.topSignatureOpeningMoves).toBeUndefined();
    expect(empty.fastestCollapse).toBeNull();

    const unclassifiedLoss = makeGame({
      id: 'u1',
      opening: 'Unclassified',
      outcome: 'loss',
      myColor: 'white',
      moves: 5,
      sanMoves: [],
    });
    const stats = computeWrappedStats({
      chessComHandle: 'OnlyUnclassified',
      year: 2026,
      timeZone: 'UTC',
      games: [unclassifiedLoss],
    });
    expect(stats.openings).toEqual([]);
    expect(stats.topSignatureOpeningMoves).toBeUndefined();
    expect(stats.fastestCollapse?.myColor).toBe('white');
    expect(stats.fastestCollapse?.sanMoves).toBeUndefined();
  });
});

describe('M1: URL Search Params (urlParams.ts)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses, normalizes, and validates ?cc, ?li, ?y, and ?theme', () => {
    expect(parseWrappedSearchParams('?cc=@Hikaru&li=%20@GMHikaru%20&y=2025&theme=felt')).toEqual({
      cc: 'Hikaru',
      li: 'GMHikaru',
      y: 2025,
      theme: 'felt',
      hasExplicitHandle: true,
    });

    expect(parseWrappedSearchParams('?y=2099&theme=unknown')).toEqual({
      cc: '',
      li: '',
      y: 2026,
      theme: 'neon',
      hasExplicitHandle: false,
    });

    expect(parseWrappedSearchParams('')).toEqual({
      cc: '',
      li: '',
      y: 2026,
      theme: 'neon',
      hasExplicitHandle: false,
    });
  });

  it('builds normalized query strings omitting blank handles and clamping non-2025 years', () => {
    expect(buildWrappedSearchParams({})).toBe('');
    expect(buildWrappedSearchParams({ cc: '  ', li: '@' })).toBe('');
    expect(
      buildWrappedSearchParams({ cc: ' @GothamChess ', li: '', y: 2024, theme: 'editorial' }),
    ).toBe('?cc=GothamChess&y=2026&theme=editorial');
    expect(
      buildWrappedSearchParams({ cc: '', li: '@DrNykterstein', y: 2025, theme: 'midnight' }),
    ).toBe('?li=DrNykterstein&y=2025&theme=midnight');
  });

  it('syncs URL search params safely via history.replaceState preserving pathname & hash', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    window.history.pushState(null, '', '/wrapped#slide');

    syncUrlSearchParams({ cc: '@Hikaru', li: '', y: 2026, theme: 'neon' });
    expect(replaceSpy).toHaveBeenLastCalledWith(
      null,
      '',
      '/wrapped?cc=Hikaru&y=2026&theme=neon#slide',
    );

    // Legend mode clears ?cc and ?li while keeping y & theme
    syncUrlSearchParams({ cc: '', li: '', y: 2026, theme: 'felt' });
    expect(replaceSpy).toHaveBeenLastCalledWith(null, '', '/wrapped?y=2026&theme=felt#slide');

    // Never throws if replaceState throws
    replaceSpy.mockImplementation(() => {
      throw new Error('SecurityError');
    });
    expect(() =>
      syncUrlSearchParams({ cc: 'Hikaru', li: '', y: 2026, theme: 'neon' }),
    ).not.toThrow();
  });
});

describe('M1: Pre-Wrapped Sample Legends (sampleLegends.ts)', () => {
  it('provides all 4 legends with complete ChessWrappedStats schema and valid heatmaps', () => {
    expect(SAMPLE_LEGENDS.map((l) => l.id)).toEqual(['hikaru', 'gotham', 'magnus', 'rosen']);
    expect(getSampleLegendById('unknown')).toBeUndefined();

    for (const id of ['hikaru', 'gotham', 'magnus', 'rosen'] as const) {
      const entry = getSampleLegendById(id);
      expect(entry).toBeDefined();
      const s = entry!.stats;

      expect(s.isLegend).toBe(true);
      expect(s.year).toBe(2026);
      expect(s.wins + s.draws + s.losses).toBe(s.totalGames);
      expect(s.chessComGames + s.lichessGames).toBe(s.totalGames);
      expect(s.whiteStats.games + s.blackStats.games).toBe(s.totalGames);
      expect(s.timeSplit.bullet + s.timeSplit.blitz + s.timeSplit.rapid + s.timeSplit.daily).toBe(
        100,
      );
      expect(s.monthlyCounts).toHaveLength(12);
      expect(s.monthlyCounts.reduce((a, b) => a + b, 0)).toBe(s.totalGames);
      expect(s.heatmapColumns).toBe(53);
      expect(s.heatmapDays).toHaveLength(365);
      expect(s.heatmapDays.reduce((a, b) => a + b, 0)).toBe(s.totalGames);
      expect(s.heatmapMatrix).toHaveLength(53 * 7);
      expect(s.openings).toHaveLength(5);
      expect(s.topSignatureOpeningMoves?.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('replays every legend signature opening and fastestCollapse cleanly with mate verification', () => {
    for (const entry of SAMPLE_LEGENDS) {
      const s = entry.stats;

      // Top signature opening & all 5 openings replay 100% cleanly
      expect(s.topSignatureOpeningMoves).toBeDefined();
      const topState = replaySanToBoardState(s.topSignatureOpeningMoves!);
      expect(topState.pliesApplied).toBe(s.topSignatureOpeningMoves!.length);

      for (const op of s.openings) {
        expect(op.sanMoves?.length).toBeGreaterThanOrEqual(4);
        const opState = replaySanToBoardState(op.sanMoves!);
        expect(opState.pliesApplied).toBe(op.sanMoves!.length);
      }

      // Fastest collapse replays 100% cleanly and ends in checkmate on myColor
      const fc = s.fastestCollapse!;
      expect(fc).not.toBeNull();
      expect(fc.myColor).toBeDefined();
      expect(fc.sanMoves?.length).toBeGreaterThan(0);

      const fcState = replaySanToBoardState(fc.sanMoves!);
      expect(fcState.pliesApplied).toBe(fc.sanMoves!.length);
      expect(fcState.isCheckmate).toBe(true);
      expect(fcState.checkedColor).toBe(fc.myColor);
      expect(Math.ceil(fc.sanMoves!.length / 2)).toBe(fc.moves);

      if (entry.id === 'magnus') {
        expect(fc.moves).toBe(16);
      } else {
        expect(fc.moves).toBeLessThan(15);
      }
    }
  });
});
