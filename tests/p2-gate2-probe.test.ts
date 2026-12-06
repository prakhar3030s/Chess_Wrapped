import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { MiniBoard } from '../src/components/MiniBoard.js';
import { StoryFlow } from '../src/components/StoryFlow.js';
import { Slide1Identity } from '../src/components/slides/Slide1Identity.js';
import { Slide3TimeControl } from '../src/components/slides/Slide3TimeControl.js';
import { Slide4Openings } from '../src/components/slides/Slide4Openings.js';
import { Slide5HighsLows } from '../src/components/slides/Slide5HighsLows.js';
import { Slide6TiltDiagnosis } from '../src/components/slides/Slide6TiltDiagnosis.js';
import { getSampleLegendById } from '../src/data/sampleLegends.js';
import { replaySanToBoardState } from '../src/engine/miniBoard.js';
import { sfx } from '../src/utils/sfx.js';
import { buildWrappedSearchParams, parseWrappedSearchParams } from '../src/utils/urlParams.js';

function getGotham() {
  return structuredClone(getSampleLegendById('gotham')!.stats);
}

describe('Gate 2 Probe 1: replaySanToBoardState tricky chess edge cases', () => {
  it('handles en passant with diagonal pin and check suffix', () => {
    const diagEp = replaySanToBoardState([
      'e4',
      'a6',
      'e5',
      'g6',
      'c4',
      'Bg7',
      'c5',
      'Bf8',
      'Ke2',
      'Nh6',
      'Kd3',
      'Ng8',
      'Kc3',
      'Nh6',
      'Kb3',
      'Ng8',
      'Ka3',
      'd5',
      'exd6',
    ]);
    expect(diagEp.pliesApplied).toBe(19);
    expect(diagEp.kingSquares.white).toBe('a3');
    expect(diagEp.squares[4][2]).toEqual({ type: 'P', color: 'white' });
    expect(diagEp.squares[4][3]).toBeNull();
    expect(diagEp.squares[5][3]).toEqual({ type: 'P', color: 'white' });

    const epCheck = replaySanToBoardState(['e4', 'e6', 'e5', 'Ke7', 'd4', 'd5', 'exd6+']);
    expect(epCheck.pliesApplied).toBe(7);
    expect(epCheck.squares[4][3]).toBeNull();
    expect(epCheck.squares[5][3]).toEqual({ type: 'P', color: 'white' });
    expect(epCheck.checkedColor).toBe('black');
    expect(epCheck.isCheckmate).toBe(false);
  });

  it('handles underpromotions with check and mate (e8=N+, bxa8=R+, g1=R#!)', () => {
    const rookPromoCheck = replaySanToBoardState([
      'e4',
      'd5',
      'exd5',
      'c6',
      'dxc6',
      'Qd7',
      'cxb7',
      'Kd8',
      'bxa8=R+',
    ]);
    expect(rookPromoCheck.pliesApplied).toBe(9);
    expect(rookPromoCheck.squares[7][0]).toEqual({ type: 'R', color: 'white' });
    expect(rookPromoCheck.checkedColor).toBe('black');
    expect(rookPromoCheck.isCheckmate).toBe(false);

    const knightPromoCheck = replaySanToBoardState([
      'd4',
      'e5',
      'dxe5',
      'f6',
      'exf6',
      'Qe7',
      'fxe7+',
      'Kf7',
      'Nc3',
      'g6',
      'a3',
      'Kg7',
      'e8=N+',
    ]);
    expect(knightPromoCheck.pliesApplied).toBe(13);
    expect(knightPromoCheck.squares[7][4]).toEqual({ type: 'N', color: 'white' });
    expect(knightPromoCheck.checkedColor).toBe('black');
    expect(knightPromoCheck.isCheckmate).toBe(false);

    const g1RookCheck = replaySanToBoardState([
      'e3',
      'g5',
      'Ba6',
      'g4',
      'Nf3',
      'gxf3',
      'a3',
      'fxg2',
      'Qe2',
      'g1=R#!',
    ]);
    expect(g1RookCheck.pliesApplied).toBe(10);
    expect(g1RookCheck.squares[0][6]).toEqual({ type: 'R', color: 'black' });
    expect(g1RookCheck.checkedColor).toBe('white');
    expect(g1RookCheck.isCheckmate).toBe(true);
  });

  it('handles ambiguous rooks where one rook is diagonally pinned and castling + rook disambiguation', () => {
    const rookDiagPin = replaySanToBoardState([
      'f4',
      'e5',
      'fxe5',
      'd6',
      'exd6',
      'Bxd6',
      'Nf3',
      'Nf6',
      'e4',
      'O-O',
      'Bd3',
      'Nc6',
      'O-O',
      'Bg4',
      'Be2',
      'Bc5+',
      'Rf2',
      'Qe7',
      'a4',
      'Rad8',
      'Ra3',
      'Rfe8',
      'Rd3',
      'Qe6',
      'Rd5',
      'Bb6',
      'Rf5',
      'Nd4',
      'Rf4',
    ]);
    expect(rookDiagPin.pliesApplied).toBe(29);
    expect(rookDiagPin.squares[1][5]).toEqual({ type: 'R', color: 'white' });
    expect(rookDiagPin.squares[3][5]).toEqual({ type: 'R', color: 'white' });
    expect(rookDiagPin.squares[4][5]).toBeNull();

    const castleDisamb = replaySanToBoardState([
      'e4',
      'e5',
      'Nf3',
      'Nc6',
      'Bc4',
      'Bc5',
      'O-O',
      'Nf6',
      'd3',
      'O-O',
      'Nc3',
      'd6',
      'Bg5',
      'Be6',
      'Nd5',
      'Bxd5',
      'Bxd5',
      'Qd7',
      'Qd2',
      'Nxd5',
      'exd5',
      'Ne7',
      'Rfe1',
      'Rfe8',
      'Re4',
      'Rad8',
      'Rae1',
    ]);
    expect(castleDisamb.pliesApplied).toBe(27);
    expect(castleDisamb.kingSquares).toEqual({ white: 'g1', black: 'g8' });
    expect(castleDisamb.squares[0][4]).toEqual({ type: 'R', color: 'white' });
    expect(castleDisamb.squares[3][4]).toEqual({ type: 'R', color: 'white' });
    expect(castleDisamb.squares[0][0]).toBeNull();
  });

  it('replays a 220-ply game cleanly without drift or slowdown', () => {
    const moves: string[] = [
      'e4',
      'e5',
      'Nf3',
      'Nc6',
      'Bc4',
      'Bc5',
      'O-O',
      'Nf6',
      'd3',
      'O-O',
      'c3',
      'a6',
    ];
    for (let i = 0; i < 52; i++) {
      moves.push('Na3', 'Rb8', 'Nb1', 'Ra8');
    }
    expect(moves.length).toBe(220);
    const state = replaySanToBoardState(moves);
    expect(state.pliesApplied).toBe(220);
    expect(state.turn).toBe('white');
    expect(state.kingSquares).toEqual({ white: 'g1', black: 'g8' });
    expect(state.lastMove).toEqual({ from: 'b8', to: 'a8' });
  });

  it('handles Crazyhouse @ drops, result markers, and nullish tokens cleanly', () => {
    const crazyhouse = replaySanToBoardState(['e4', 'e5', 'N@f3', 'Nc6']);
    expect(crazyhouse.pliesApplied).toBe(2);
    expect(crazyhouse.turn).toBe('white');
    expect(crazyhouse.lastMove).toEqual({ from: 'e7', to: 'e5' });

    const pgnResultToken = replaySanToBoardState(['e4', 'e5', '1-0', 'Nf3']);
    expect(pgnResultToken.pliesApplied).toBe(2);
    expect(pgnResultToken.turn).toBe('white');

    const nullishTokens = replaySanToBoardState(['e4', undefined as unknown as string, 'e5']);
    expect(nullishTokens.pliesApplied).toBe(1);
    expect(nullishTokens.turn).toBe('black');
  });

  it('rejects malformed mid-board promotion e4=Q / exd5=N', () => {
    const badPromoPush = replaySanToBoardState(['e4=Q', 'e5']);
    expect(badPromoPush.pliesApplied).toBe(0);

    const badPromoCap = replaySanToBoardState(['e4', 'd5', 'exd5=N']);
    expect(badPromoCap.pliesApplied).toBe(2);
  });

  it('rejects occupied-path castling O-O / O-O-O', () => {
    const corruptKingsideCastle = replaySanToBoardState(['e4', 'e5', 'O-O']);
    expect(corruptKingsideCastle.pliesApplied).toBe(2);

    const corruptQueensideCastle = replaySanToBoardState(['d4', 'd5', 'O-O-O']);
    expect(corruptQueensideCastle.pliesApplied).toBe(2);
  });
});

describe('Gate 2 Probe 2: UI Boundary Cases & URL Deep Links', () => {
  beforeEach(() => {
    sfx.setEnabled(false);
    sfx.dispose();
  });

  afterEach(() => {
    cleanup();
    sfx.setEnabled(false);
    sfx.dispose();
    vi.restoreAllMocks();
  });

  it('Slide1Identity & Slide3TimeControl & Slide6TiltDiagnosis handle negative eloDelta, zero timeSplit, and zero eloDrop', () => {
    const stats = getGotham();
    stats.eloDelta = -45;
    stats.timeSplit = { bullet: 0, blitz: 0, rapid: 0, daily: 0 };
    stats.worstTilt.eloDrop = 0;

    render(createElement(Slide1Identity, { stats }));
    expect(screen.getByText('-45 ELO')).toBeInTheDocument();
    cleanup();

    render(createElement(Slide3TimeControl, { stats }));
    expect(screen.getByText(/No time-control data/i)).toBeInTheDocument();
    cleanup();

    render(createElement(Slide6TiltDiagnosis, { stats }));
    expect(screen.queryByText(/ELO EVAPORATED/i)).toBeNull();
  });

  it('Slide4Openings handles invalid first SAN token, empty openings, and missing topSignatureOpeningMoves', () => {
    const stats = getGotham();
    stats.openings = [];
    stats.topSignatureOpeningMoves = undefined;
    stats.mostLethal = null;
    stats.cursedHabit = null;

    const { container } = render(createElement(Slide4Openings, { stats }));
    expect(screen.getByText(/No classified opening repertoire data/i)).toBeInTheDocument();
    expect(screen.getByTestId('slide4-miniboard')).toBeInTheDocument();
    expect(container.querySelector('[data-piece="white-N"][data-square="f3"]')).not.toBeNull();
    expect(container.querySelector('[data-piece="black-N"][data-square="c6"]')).not.toBeNull();
  });

  it('Slide5HighsLows handles myColor=black, missing myColor with non-mate collapse, and empty sanMoves', () => {
    const stats = getGotham();
    stats.fastestCollapse = {
      moves: 4,
      oppName: 'Foe',
      platform: 'chesscom',
      timeClass: 'bullet',
      url: '',
      sanMoves: ['f3', 'e5', 'g4', 'Qh4+'],
    };

    const { container, rerender } = render(createElement(Slide5HighsLows, { stats }));
    expect(container.querySelector('rect[data-square="e1"]')).toHaveAttribute(
      'data-king-highlight',
      'true',
    );
    expect(screen.queryByTestId('inspect-crime-scene-link')).toBeNull();

    stats.fastestCollapse = {
      moves: 5,
      oppName: 'Foe',
      platform: 'lichess',
      timeClass: 'blitz',
      url: 'https://lichess.org/xyz',
      myColor: 'black',
      sanMoves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'],
    };
    rerender(createElement(Slide5HighsLows, { stats }));
    expect(container.querySelector('rect[data-square="e8"]')).toHaveAttribute(
      'data-king-highlight',
      'true',
    );
    expect(screen.getByTestId('inspect-crime-scene-link')).toHaveAttribute(
      'href',
      'https://lichess.org/xyz',
    );

    stats.fastestCollapse = {
      moves: 5,
      oppName: 'Foe',
      platform: 'lichess',
      timeClass: 'blitz',
      url: 'https://lichess.org/xyz',
      myColor: 'black',
      sanMoves: [],
    };
    rerender(createElement(Slide5HighsLows, { stats }));
    expect(screen.queryByTestId('slide5-miniboard')).toBeNull();
    expect(screen.getByTestId('collapse-board-fallback')).toBeInTheDocument();
  });

  it('StoryFlow ignores keyboard on inputs/contenteditable, ignores vertical swipes, and clamps rapid slide changes', () => {
    const onComplete = vi.fn();
    function Harness() {
      const [slide, setSlide] = useState(0);
      return createElement(
        'div',
        null,
        createElement('input', { 'data-testid': 'outside-input' }),
        createElement('div', { 'data-testid': 'editable-div', contentEditable: 'true' }),
        createElement(StoryFlow, {
          stats: getGotham(),
          currentSlide: slide,
          onSlideChange: setSlide,
          onComplete,
        }),
      );
    }

    render(createElement(Harness));
    const input = screen.getByTestId('outside-input');
    const editable = screen.getByTestId('editable-div');
    const stage = screen.getByTestId('story-stage');

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');

    fireEvent.keyDown(input, { key: 'ArrowRight' });
    fireEvent.keyDown(input, { key: ' ' });
    fireEvent.keyDown(editable, { key: 'ArrowRight' });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');

    fireEvent.touchStart(stage, { changedTouches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 150, clientY: 250 }] });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');

    fireEvent.touchStart(stage, { changedTouches: [{ clientX: 200, clientY: 100 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 165, clientY: 102 }] });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');

    for (let i = 0; i < 6; i++) {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    }
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 7 / 7');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('URL deep links handle special characters, @@@, and invalid ?y/?theme', () => {
    expect(parseWrappedSearchParams('?cc=%40%40%40&li=%20%20&y=abc&theme=cyberpunk')).toEqual({
      cc: '',
      li: '',
      y: 2026,
      theme: 'neon',
      hasExplicitHandle: false,
    });

    expect(
      parseWrappedSearchParams('?cc=user_one-2&li=Magnus%2BCarlsen&y=2025&theme=editorial'),
    ).toEqual({
      cc: 'user_one-2',
      li: 'Magnus+Carlsen',
      y: 2025,
      theme: 'editorial',
      hasExplicitHandle: true,
    });

    expect(buildWrappedSearchParams({ cc: 'user_one-2', li: 'a+b', y: 9999, theme: 'felt' })).toBe(
      '?cc=user_one-2&li=a%2Bb&y=2026&theme=felt',
    );
  });

  it('App handles invalid URL ?y/?theme without triggering worker when handles are @@@', () => {
    window.history.pushState(null, '', '/?cc=@@@&y=invalid&theme=bogus');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    render(createElement(App));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('YOUR 2026 IN 64 SQUARES.');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('loading-overlay')).toBeNull();
  });

  it('MiniBoard renders safely with empty moves', () => {
    const { container } = render(createElement(MiniBoard, { sanMoves: [], testId: 'empty-mb' }));
    expect(container.querySelectorAll('rect[data-square]')).toHaveLength(64);
    expect(container.querySelectorAll('[data-piece]')).toHaveLength(32);
  });
});
