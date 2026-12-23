import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BentoPreview } from '../src/components/BentoPreview.js';
import { MiniBoard } from '../src/components/MiniBoard.js';
import { StoryFlow } from '../src/components/StoryFlow.js';
import { Slide1Identity } from '../src/components/slides/Slide1Identity.js';
import { Slide2Distance } from '../src/components/slides/Slide2Distance.js';
import { Slide3TimeControl } from '../src/components/slides/Slide3TimeControl.js';
import { Slide4Openings } from '../src/components/slides/Slide4Openings.js';
import { Slide5HighsLows } from '../src/components/slides/Slide5HighsLows.js';
import { Slide6TiltDiagnosis } from '../src/components/slides/Slide6TiltDiagnosis.js';
import { Slide7Archetype } from '../src/components/slides/Slide7Archetype.js';
import { getSampleLegendById } from '../src/data/sampleLegends.js';
import { THEMES } from '../src/themes/tokens.js';
import type { ChessWrappedStats, ThemeId } from '../src/types/index.js';
import { sfx } from '../src/utils/sfx.js';

function getHikaruStats(): ChessWrappedStats {
  const legend = getSampleLegendById('hikaru');
  if (!legend) throw new Error('Expected hikaru sample legend');
  return structuredClone(legend.stats);
}

function getGothamStats(): ChessWrappedStats {
  const legend = getSampleLegendById('gotham');
  if (!legend) throw new Error('Expected gotham sample legend');
  return structuredClone(legend.stats);
}

function getMagnusStats(): ChessWrappedStats {
  const legend = getSampleLegendById('magnus');
  if (!legend) throw new Error('Expected magnus sample legend');
  return structuredClone(legend.stats);
}

describe('M3: MiniBoard SVG Component', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders 64 squares with white and black orientation and accurate piece placement', () => {
    const { container, rerender } = render(
      createElement(MiniBoard, {
        sanMoves: ['e4', 'e5', 'Nf3'],
        orientation: 'white',
        caption: 'Opening Preview',
        testId: 'test-miniboard',
      }),
    );

    const svg = screen.getByTestId('test-miniboard');
    expect(svg).toHaveAttribute('viewBox', '0 0 256 256');
    expect(svg).toHaveAttribute('role', 'img');
    expect(screen.getByText('Opening Preview')).toBeInTheDocument();

    const squares = container.querySelectorAll('rect[data-square]');
    expect(squares).toHaveLength(64);

    // White orientation: a8 is top-left (x=0, y=0), h1 is bottom-right (x=224, y=224)
    const a8White = container.querySelector('rect[data-square="a8"]');
    const h1White = container.querySelector('rect[data-square="h1"]');
    expect(a8White).toHaveAttribute('x', '0');
    expect(a8White).toHaveAttribute('y', '0');
    expect(h1White).toHaveAttribute('x', '224');
    expect(h1White).toHaveAttribute('y', '224');

    // Piece assertions after 1. e4 e5 2. Nf3
    expect(container.querySelector('[data-piece="white-P"][data-square="e4"]')).not.toBeNull();
    expect(container.querySelector('[data-piece="black-P"][data-square="e5"]')).not.toBeNull();
    expect(container.querySelector('[data-piece="white-N"][data-square="f3"]')).not.toBeNull();
    expect(container.querySelector('[data-piece="white-K"][data-square="e1"]')).not.toBeNull();

    // Flip to black orientation: h1 is top-left (x=0, y=0), a8 is bottom-right (x=224, y=224)
    rerender(
      createElement(MiniBoard, {
        sanMoves: ['e4', 'e5', 'Nf3'],
        orientation: 'black',
        testId: 'test-miniboard',
      }),
    );

    const h1Black = container.querySelector('rect[data-square="h1"]');
    const a8Black = container.querySelector('rect[data-square="a8"]');
    expect(h1Black).toHaveAttribute('x', '0');
    expect(h1Black).toHaveAttribute('y', '0');
    expect(a8Black).toHaveAttribute('x', '224');
    expect(a8Black).toHaveAttribute('y', '224');
  });

  it('highlights the specified king in #FF3B30 taking precedence over lastMove tint and respects maxPlies', () => {
    // 1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O -> white king moved to g1 (lastMove.to = 'g1')
    const { container } = render(
      createElement(MiniBoard, {
        sanMoves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O', 'Bc5'],
        maxPlies: 7,
        orientation: 'white',
        highlightKingColor: 'white',
        showLastMove: true,
        testId: 'king-precedence-board',
      }),
    );

    const g1Rect = container.querySelector('rect[data-square="g1"]');
    expect(g1Rect).toHaveAttribute('fill', '#FF3B30');
    expect(g1Rect).toHaveAttribute('data-king-highlight', 'true');
    // Only 1 square should have the king highlight
    expect(container.querySelectorAll('[data-king-highlight="true"]')).toHaveLength(1);
    // Only 7 plies applied: Bc5 should NOT be on c5
    expect(container.querySelector('[data-piece="black-B"][data-square="c5"]')).toBeNull();
    expect(container.querySelector('[data-piece="black-B"][data-square="f8"]')).not.toBeNull();
  });
});

describe('M3: Individual Story Slides & Null/Edge-Case Safety', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('Slide1Identity renders badges, immediate count without matchMedia, rAF cleanup when active, and UNRATED/0 peak', () => {
    const hikaru = getHikaruStats();
    const { unmount } = render(createElement(Slide1Identity, { stats: hikaru }));

    expect(screen.getByText('1. e4')).toBeInTheDocument();
    expect(screen.getByText('CHESS.COM @Hikaru')).toBeInTheDocument();
    expect(screen.getByText('LICHESS @GMHikaru')).toBeInTheDocument();
    expect(screen.getByTestId('slide1-total-games')).toHaveTextContent('10,420');
    expect(screen.getByText(/PEAK BLITZ • CHESS\.COM/i)).toBeInTheDocument();
    expect(screen.getByTestId('slide1-peak-rating')).toHaveTextContent('3,342');
    unmount();

    // Test rAF path + cancelAnimationFrame cleanup when matchMedia is available and motion is allowed
    const origMatchMedia = window.matchMedia;
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 42);
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockReturnValue({ matches: false }),
    });

    const unratedStats = getGothamStats();
    unratedStats.peakRating = 0;
    unratedStats.lichessHandle = '';
    const r = render(createElement(Slide1Identity, { stats: unratedStats }));
    expect(rafSpy).toHaveBeenCalled();
    expect(screen.getByTestId('slide1-peak-rating')).toHaveTextContent('UNRATED');
    expect(screen.getByText('0 PEAK')).toBeInTheDocument();
    expect(screen.queryByText(/LICHESS @/i)).toBeNull();

    r.unmount();
    expect(cafSpy).toHaveBeenCalledWith(42);

    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: origMatchMedia,
    });
  });

  it('Slide2Distance renders total moves, avg moves, and pawnKm', () => {
    const stats = getHikaruStats();
    render(createElement(Slide2Distance, { stats }));

    expect(screen.getByTestId('slide2-total-moves')).toHaveTextContent(
      stats.totalMoves.toLocaleString('en-US'),
    );
    expect(screen.getByText(/37 moves\/game/i)).toBeInTheDocument();
    expect(screen.getByText(/19\.3 kilometers/i)).toBeInTheDocument();
  });

  it('Slide3TimeControl normalizes segmented bar widths when percentages sum to 99 or 101 and handles 0 color games', () => {
    const stats = getGothamStats();
    stats.timeSplit = { bullet: 25, blitz: 50, rapid: 26, daily: 0 }; // sum = 101
    stats.whiteStats = { games: 0, wins: 0, draws: 0, losses: 0, winRate: 0, bestOpening: null };
    stats.blackStats = { games: 0, wins: 0, draws: 0, losses: 0, winRate: 0, bestOpening: null };

    render(createElement(Slide3TimeControl, { stats }));

    expect(screen.getByTestId('slide3-hours')).toHaveTextContent('196');
    const bulletSeg = screen.getByTestId('time-segment-bullet');
    const blitzSeg = screen.getByTestId('time-segment-blitz');
    const rapidSeg = screen.getByTestId('time-segment-rapid');
    expect(screen.queryByTestId('time-segment-daily')).toBeNull();

    const wBullet = Number.parseFloat(bulletSeg.style.width);
    const wBlitz = Number.parseFloat(blitzSeg.style.width);
    const wRapid = Number.parseFloat(rapidSeg.style.width);
    expect(wBullet + wBlitz + wRapid).toBeCloseTo(100, 4);

    expect(screen.getByTestId('white-split-card')).toHaveTextContent('—');
    expect(screen.getByTestId('white-split-card')).toHaveTextContent('0 GAMES');
    expect(screen.getByTestId('black-split-card')).toHaveTextContent('—');
    expect(screen.getByTestId('black-split-card')).toHaveTextContent('0 GAMES');
  });

  it('Slide4Openings handles null mostLethal/cursedHabit and falls back through topSignatureOpeningMoves & canonical moves', () => {
    const stats = getGothamStats();
    stats.mostLethal = null;
    stats.cursedHabit = null;
    stats.openings[0].sanMoves = ['INVALID_SAN'];
    stats.topSignatureOpeningMoves = undefined;
    // Openings[0].name is 'Vienna Game' -> getCanonicalOpeningMoves('Vienna Game') ends with Qh5

    const { container } = render(createElement(Slide4Openings, { stats }));

    expect(screen.getByTestId('opening-row-0')).toHaveTextContent('1. Vienna Game');
    expect(screen.getByTestId('most-lethal-card')).toHaveTextContent(
      /Not enough qualified opening samples/i,
    );
    expect(screen.getByTestId('cursed-habit-card')).toHaveTextContent(
      /No recurring cursed opening detected/i,
    );
    expect(screen.getByTestId('slide4-miniboard')).toBeInTheDocument();
    // Canonical Vienna Game places White Queen on h5
    expect(container.querySelector('[data-piece="white-Q"][data-square="h5"]')).not.toBeNull();

    // Opening bars scale proportionally to the top opening pct (top opening bar is 100%)
    const firstBar = screen.getByTestId('opening-row-0').querySelector('.h-full') as HTMLElement;
    expect(firstBar.style.width).toBe('100%');
  });

  it('Slide5HighsLows handles null giantKiller, guarded URL, <15 moves badge, missing sanMoves fallback, and missing myColor inference', () => {
    // Case A: legacy collapse missing myColor + '#' URL + null giantKiller
    const legacy = getGothamStats();
    legacy.giantKiller = null;
    legacy.fastestCollapse = {
      moves: 11,
      oppName: 'IM_Tactical',
      platform: 'chesscom',
      timeClass: 'blitz',
      url: '#',
      // myColor intentionally omitted to test inference (Qf2# checks White on e1/f1!)
      sanMoves: legacy.fastestCollapse!.sanMoves,
    };

    const { container, rerender } = render(createElement(Slide5HighsLows, { stats: legacy }));

    expect(screen.getByTestId('giant-killer-card')).toHaveTextContent(
      /No higher-rated upset victories/i,
    );
    expect(screen.getByTestId('fastest-collapse-card')).toHaveTextContent('FASTEST COLLAPSE');
    expect(screen.getByTestId('fastest-collapse-card')).not.toHaveTextContent(
      'FASTEST COLLAPSE ??',
    );
    expect(screen.getByTestId('under-15-badge')).toHaveTextContent('< 15 MOVES');
    expect(screen.queryByTestId('inspect-crime-scene-link')).toBeNull();
    const board = screen.getByTestId('slide5-miniboard');
    expect(board).toBeInTheDocument();
    // White king moved to f1 before Qf2# -> f1 must be highlighted in #FF3B30
    const f1Rect = container.querySelector('rect[data-square="f1"]');
    expect(f1Rect).toHaveAttribute('fill', '#FF3B30');
    expect(f1Rect).toHaveAttribute('data-king-highlight', 'true');

    // Case B: missing sanMoves omits MiniBoard & shows fallback; moves >= 15 omits <15 badge; valid url renders link
    const magnus = getMagnusStats();
    magnus.fastestCollapse = {
      moves: 16,
      oppName: 'GrandmasterX',
      platform: 'lichess',
      timeClass: 'blitz',
      url: 'https://lichess.org/abcdef12',
    };
    rerender(createElement(Slide5HighsLows, { stats: magnus }));

    expect(screen.queryByTestId('under-15-badge')).toBeNull();
    expect(screen.getByTestId('inspect-crime-scene-link')).toHaveAttribute(
      'href',
      'https://lichess.org/abcdef12',
    );
    expect(screen.queryByTestId('slide5-miniboard')).toBeNull();
    expect(screen.getByTestId('collapse-board-fallback')).toBeInTheDocument();
  });

  it('Slide6TiltDiagnosis handles null dayWinRate, no_midnight_games, and worstTilt.losses < 2', () => {
    const stats = getHikaruStats();
    stats.dayGames = 0;
    stats.dayWinRate = null;
    stats.midnightGames = 0;
    stats.midnightWinRate = null;
    stats.midnightStatus = 'no_midnight_games';
    stats.worstTilt = {
      losses: 1,
      minutes: 1,
      dateStr: 'None',
      eloDrop: 0,
      startTimestamp: 0,
      endTimestamp: 0,
    };

    const { rerender } = render(createElement(Slide6TiltDiagnosis, { stats }));

    expect(screen.getByTestId('daytime-winrate-card')).toHaveTextContent('—');
    expect(screen.getByTestId('daytime-winrate-card')).toHaveTextContent('0 daytime games');
    expect(screen.getByTestId('midnight-winrate-card')).toHaveTextContent('—');
    expect(screen.getByTestId('midnight-winrate-card')).toHaveTextContent('0 games after midnight');
    expect(screen.queryByTestId('tilt-alert-box')).toBeNull();
    expect(screen.getByTestId('no-tilt-box')).toHaveTextContent('No tilt spirals detected');
    expect(screen.getByTestId('one-more-game-stat')).toHaveTextContent('78.4%');

    // When worstTilt.losses >= 2, pulsing alert box renders
    const tilted = getGothamStats();
    rerender(createElement(Slide6TiltDiagnosis, { stats: tilted }));
    expect(screen.getByTestId('tilt-alert-box')).toHaveClass('animate-alert-border');
    expect(screen.getByTestId('tilt-alert-box')).toHaveTextContent('7 STRAIGHT LOSSES IN 34 MIN');
  });

  it('Slide7Archetype renders italic serif archetype name, roast, and unveil CTA', () => {
    const stats = getGothamStats();
    const onUnveilBento = vi.fn();
    render(createElement(Slide7Archetype, { stats, onUnveilBento }));

    const nameEl = screen.getByTestId('archetype-name');
    expect(nameEl).toHaveTextContent('The Gambiteer');
    expect(nameEl).toHaveClass('font-serif', 'italic');
    expect(screen.getByTestId('archetype-roast')).toHaveTextContent(stats.archetype.roast);

    fireEvent.click(screen.getByTestId('unveil-bento-btn'));
    expect(onUnveilBento).toHaveBeenCalledTimes(1);
  });
});

describe('M3: StoryFlow Navigation, Tap Zones, Swipe, Keyboard & SFX', () => {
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

  function ControlledStory({
    initialSlide = 0,
    onComplete = vi.fn(),
  }: {
    initialSlide?: number;
    onComplete?: () => void;
  }) {
    const [slide, setSlide] = useState(initialSlide);
    return createElement(StoryFlow, {
      stats: getHikaruStats(),
      currentSlide: slide,
      onSlideChange: setSlide,
      onComplete,
    });
  }

  it('navigates via buttons, progress bars, and triggers SFX including low-time on Slide 6 & reveal on Slide 7', () => {
    const snapSpy = vi.spyOn(sfx, 'playPieceSnap');
    const tickSpy = vi.spyOn(sfx, 'playClockTick');
    const warnSpy = vi.spyOn(sfx, 'playLowTimeWarning');
    const revealSpy = vi.spyOn(sfx, 'playRevealCadence');

    const onComplete = vi.fn();
    render(createElement(ControlledStory, { onComplete }));

    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');
    expect(screen.getByTestId('story-prev-btn')).toHaveStyle({ visibility: 'hidden' });

    // Tablist / tabpanel ARIA wiring & roving tabIndex & selectable stage
    const firstTab = screen.getByTestId('story-progress-0');
    const secondTab = screen.getByTestId('story-progress-1');
    expect(firstTab).toHaveAttribute('aria-selected', 'true');
    expect(firstTab).toHaveAttribute('tabindex', '0');
    expect(firstTab).toHaveAttribute('aria-controls', 'story-tabpanel-0');
    expect(secondTab).toHaveAttribute('tabindex', '-1');

    const tabpanel = screen.getByRole('tabpanel');
    expect(tabpanel).toHaveAttribute('id', 'story-tabpanel-0');
    expect(tabpanel).toHaveAttribute('aria-labelledby', 'story-slide-tab-0');

    const stageEl = screen.getByTestId('story-stage');
    expect(stageEl).not.toHaveClass('select-none');
    expect(screen.getByTestId('story-tap-cue-next')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('story-next-btn'));
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 2 / 7');
    expect(snapSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('story-prev-btn'));
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');
    expect(tickSpy).toHaveBeenCalledTimes(1);

    // Jump to Slide 6 (index 5) -> playLowTimeWarning
    fireEvent.click(screen.getByTestId('story-progress-5'));
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 6 / 7');
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // Advance to Slide 7 (index 6) -> playRevealCadence & CTA text changes
    fireEvent.click(screen.getByTestId('story-next-btn'));
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 7 / 7');
    expect(revealSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('story-next-btn')).toHaveTextContent('UNVEIL BENTO CARD →');

    // Clicking next on Slide 7 completes story
    fireEvent.click(screen.getByTestId('story-next-btn'));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('supports Skip to Card button, tap zones (measured & layoutless), swipe gestures, and guarded keyboard nav', () => {
    const onComplete = vi.fn();
    render(createElement(ControlledStory, { initialSlide: 1, onComplete }));

    const stage = screen.getByTestId('story-stage');

    // Layoutless jsdom (rect.width === 0) click on stage advances forward
    fireEvent.click(stage, { clientX: 5 });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 3 / 7');

    // Mock boundingClientRect (width 400): left (< 30% -> clientX 50) goes prev; right (clientX 300) goes next
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 400,
      bottom: 500,
      width: 400,
      height: 500,
      toJSON: () => ({}),
    });

    fireEvent.click(stage, { clientX: 50 });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 2 / 7');

    fireEvent.click(stage, { clientX: 300 });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 3 / 7');

    // Touch swipe left -> next; swipe right -> prev; trailing synthetic click within 250ms ignored
    fireEvent.touchStart(stage, { changedTouches: [{ clientX: 300, clientY: 200 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 150, clientY: 205 }] });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 4 / 7');

    // Trailing click suppressed by justSwipedRef
    fireEvent.click(stage, { clientX: 50 });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 4 / 7');

    fireEvent.touchStart(stage, { changedTouches: [{ clientX: 100, clientY: 200 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 250, clientY: 210 }] });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 3 / 7');

    // Keyboard navigation & guards
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 4 / 7');

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 3 / 7');

    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 4 / 7');

    // Modifier key ignored
    fireEvent.keyDown(window, { key: 'ArrowRight', ctrlKey: true });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 4 / 7');

    // Space dispatched from a button must not hijack button activation
    fireEvent.keyDown(screen.getByTestId('story-prev-btn'), { key: ' ' });
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 4 / 7');

    // Skip to Card button completes story
    fireEvent.click(screen.getByTestId('skip-to-card-btn'));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});

describe('M3: BentoPreview Handoff Component', () => {
  beforeEach(() => {
    sfx.setEnabled(false);
    sfx.dispose();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('switches all 4 themes with dynamic token styles, syncs URL with activeHandles, and handles Replay / Back Home', () => {
    const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    window.history.pushState(null, '', '/');

    const stats = getHikaruStats();
    const onReplayStory = vi.fn();
    const onBackHome = vi.fn();

    function ControlledBento() {
      const [themeId, setThemeId] = useState<ThemeId>('neon');
      return createElement(BentoPreview, {
        stats,
        themeId,
        activeHandles: { cc: '', li: '' },
        onSelectTheme: setThemeId,
        onReplayStory,
        onBackHome,
      });
    }

    render(createElement(ControlledBento));

    expect(screen.getByTestId('bento-preview')).toHaveAttribute('data-theme', 'neon');
    expect(screen.getByTestId('bento-ratio-btn-1-1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('bento-copy-mode-roast')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('bento-spotlight-btn-flags_upset')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('download-png-1-1-btn')).toBeInTheDocument();
    expect(screen.getByTestId('download-png-9-16-btn')).toBeInTheDocument();
    expect(screen.getByTestId('bento-summary-card')).toHaveStyle({
      backgroundColor: THEMES.neon.bg,
    });

    for (const id of ['editorial', 'felt', 'midnight', 'neon'] as const) {
      fireEvent.click(screen.getByTestId(`bento-theme-btn-${id}`));
      expect(screen.getByTestId('bento-preview')).toHaveAttribute('data-theme', id);
      expect(screen.getByTestId(`bento-theme-btn-${id}`)).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('bento-summary-card')).toHaveStyle({
        backgroundColor: THEMES[id].bg,
      });
      expect(replaceSpy).toHaveBeenLastCalledWith(null, '', `/?legend=hikaru&y=2026&theme=${id}`);
    }

    fireEvent.click(screen.getByTestId('replay-story-btn'));
    expect(onReplayStory).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('back-home-btn'));
    expect(onBackHome).toHaveBeenCalledTimes(1);
  });
});
