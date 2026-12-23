import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import indexHtmlRaw from '../index.html?raw';
import { App } from '../src/App.js';
import { buildCacheKey, CACHE_PREFIX, readCachedSummary } from '../src/data/cache.js';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends.js';
import { PALETTE, THEMES } from '../src/themes/tokens.js';
import { sfx } from '../src/utils/sfx.js';
import { resolveTimeZone } from '../src/utils/timezone.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function ndjsonResponse(lines: unknown[]): Response {
  const payload = lines.map((line) => JSON.stringify(line)).join('\n');
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, { status: 200 });
}

function getLocalHourInTz(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(utcMs));
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  return Number(hourStr);
}

/**
 * Finds a UTC epoch timestamp on or near (year, monthIndex, day) whose local hour
 * in `timeZone` equals `targetLocalHour` (at `minute` past the hour), so Daytime
 * and After-Midnight tests are deterministic in every runner timezone.
 */
function findUtcForLocalHour(
  year: number,
  monthIndex: number,
  day: number,
  targetLocalHour: number,
  minute: number,
  timeZone: string,
): number {
  const baseUtc = Date.UTC(year, monthIndex, day, targetLocalHour, minute, 0);
  for (let offsetHours = -14; offsetHours <= 14; offsetHours++) {
    const candidate = baseUtc + offsetHours * 3_600_000;
    if (getLocalHourInTz(candidate, timeZone) === targetLocalHour) {
      return candidate;
    }
  }
  return baseUtc;
}

function formatUtcPgnDateAndTime(utcMs: number): { utcDate: string; utcTime: string } {
  const d = new Date(utcMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return { utcDate: `${yyyy}.${mm}.${dd}`, utcTime: `${hh}:${min}:${ss}` };
}

function readWorkspaceFile(relativePath: string): string {
  const proc = (
    globalThis as {
      process?: {
        cwd: () => string;
        getBuiltinModule?: (id: string) => unknown;
      };
    }
  ).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as
    { readFileSync: (filePath: string, encoding: string) => string } | undefined;
  const path = proc?.getBuiltinModule?.('node:path') as
    { resolve: (...segments: string[]) => string } | undefined;
  if (!fs || !path) {
    throw new Error('node:fs / node:path builtins unavailable in test runtime');
  }
  return fs.readFileSync(path.resolve(proc!.cwd(), relativePath), 'utf8');
}

function workspaceFileExists(relativePath: string): boolean {
  const proc = (
    globalThis as {
      process?: {
        cwd: () => string;
        getBuiltinModule?: (id: string) => unknown;
      };
    }
  ).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as
    { existsSync: (filePath: string) => boolean } | undefined;
  const path = proc?.getBuiltinModule?.('node:path') as
    { resolve: (...segments: string[]) => string } | undefined;
  if (!fs || !path) {
    throw new Error('node:fs / node:path builtins unavailable in test runtime');
  }
  return fs.existsSync(path.resolve(proc!.cwd(), relativePath));
}

function buildCombinedMockFetch(timeZone: string) {
  const dayWinTs = findUtcForLocalHour(2026, 4, 10, 14, 0, timeZone);
  const dayUpsetTs = findUtcForLocalHour(2026, 4, 11, 15, 0, timeZone);
  const tilt1Ts = findUtcForLocalHour(2026, 4, 12, 2, 10, timeZone);
  const tilt2StartTs = tilt1Ts + 20_000; // 20s requeue after loss 103
  const tilt2Ts = tilt1Ts + 5 * 60_000; // ends 5 minutes later, same 2 AM window
  const liRapidTs = findUtcForLocalHour(2026, 4, 14, 11, 30, timeZone);
  const liDailyTs = findUtcForLocalHour(2026, 4, 15, 16, 0, timeZone);

  const dayWinDt = formatUtcPgnDateAndTime(dayWinTs);
  const dayUpsetDt = formatUtcPgnDateAndTime(dayUpsetTs);
  const tilt1Dt = formatUtcPgnDateAndTime(tilt1Ts);
  const tilt2Dt = formatUtcPgnDateAndTime(tilt2StartTs);

  // Fool's Mate collapse in 2 moves (4 plies) where WrappedAce (white) gets checkmated on e1 by Qh4#
  const ccCollapsePgn = [
    '[Event "Live Chess"]',
    `[UTCDate "${tilt1Dt.utcDate}"]`,
    `[UTCTime "${tilt1Dt.utcTime}"]`,
    '[TimeControl "60+0"]',
    '[Opening "King\'s Pawn Opening"]',
    '',
    '1. f3 {[%clk 0:00:59.0]} 1... e5 {[%clk 0:00:59.0]} 2. g4 {[%clk 0:00:58.0]} 2... Qh4# {[%clk 0:00:58.0]} 0-1',
  ].join('\n');

  const ccTilt2Pgn = [
    '[Event "Live Chess"]',
    `[UTCDate "${tilt2Dt.utcDate}"]`,
    `[UTCTime "${tilt2Dt.utcTime}"]`,
    '[TimeControl "60+0"]',
    '[Opening "Vienna Game"]',
    '',
    '1. e4 {[%clk 0:00:59.0]} 1... e5 {[%clk 0:00:59.0]} 2. Nc3 {[%clk 0:00:57.0]} 2... Nf6 {[%clk 0:00:56.0]} 3. Bc4 {[%clk 0:00:54.0]} 3... Nxe4 {[%clk 0:00:53.0]} 0-1',
  ].join('\n');

  const ccDayWinPgn = [
    '[Event "Live Chess"]',
    `[UTCDate "${dayWinDt.utcDate}"]`,
    `[UTCTime "${dayWinDt.utcTime}"]`,
    '[TimeControl "180+0"]',
    '[Opening "Vienna Game: Vienna Gambit"]',
    '',
    '1. e4 {[%clk 0:02:58.0]} 1... e5 {[%clk 0:02:56.0]} 2. Nc3 {[%clk 0:02:54.0]} 2... Nf6 {[%clk 0:02:52.0]} 3. f4 {[%clk 0:02:49.0]} 3... d5 {[%clk 0:02:45.0]} 1-0',
  ].join('\n');

  const ccGiantKillerPgn = [
    '[Event "Live Chess"]',
    `[UTCDate "${dayUpsetDt.utcDate}"]`,
    `[UTCTime "${dayUpsetDt.utcTime}"]`,
    '[TimeControl "180+0"]',
    '[Opening "Vienna Game: Vienna Gambit"]',
    '',
    '1. e4 {[%clk 0:02:58.0]} 1... e5 {[%clk 0:02:56.0]} 2. Nc3 {[%clk 0:02:54.0]} 2... Nf6 {[%clk 0:02:52.0]} 3. Bc4 {[%clk 0:02:50.0]} 3... Bc5 {[%clk 0:02:48.0]} 1-0',
  ].join('\n');

  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);

    if (url === 'https://api.chess.com/pub/player/wrappedace') {
      return jsonResponse({
        username: 'WrappedAce',
        name: 'Wrapped Ace',
        url: 'https://www.chess.com/member/wrappedace',
      });
    }
    if (url === 'https://api.chess.com/pub/player/wrappedace/games/archives') {
      return jsonResponse({
        archives: ['https://api.chess.com/pub/player/wrappedace/games/2026/05'],
      });
    }
    if (url.endsWith('/2026/05')) {
      return jsonResponse({
        games: [
          {
            url: 'https://www.chess.com/game/live/101',
            end_time: Math.floor(dayWinTs / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: ccDayWinPgn,
            white: { username: 'WrappedAce', rating: 1710, result: 'win' },
            black: { username: 'ClubPlayer', rating: 1690, result: 'resigned' },
          },
          {
            url: 'https://www.chess.com/game/live/102',
            end_time: Math.floor(dayUpsetTs / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: ccGiantKillerPgn,
            white: { username: 'WrappedAce', rating: 1720, result: 'win' },
            black: { username: 'BossMaster', rating: 2045, result: 'resigned' },
          },
          {
            url: 'https://www.chess.com/game/live/103',
            end_time: Math.floor(tilt1Ts / 1000),
            rated: true,
            time_class: 'bullet',
            rules: 'chess',
            pgn: ccCollapsePgn,
            white: { username: 'WrappedAce', rating: 1695, result: 'checkmated' },
            black: { username: 'TrapKing', rating: 1705, result: 'win' },
          },
          {
            url: 'https://www.chess.com/game/live/104',
            end_time: Math.floor(tilt2Ts / 1000),
            rated: true,
            time_class: 'bullet',
            rules: 'chess',
            pgn: ccTilt2Pgn,
            white: { username: 'WrappedAce', rating: 1672, result: 'resigned' },
            black: { username: 'NightOwl', rating: 1680, result: 'win' },
          },
        ],
      });
    }

    if (url === 'https://lichess.org/api/user/WrappedAceLi') {
      return jsonResponse({ id: 'wrappedaceli', username: 'WrappedAceLi' });
    }
    if (url.startsWith('https://lichess.org/api/games/user/WrappedAceLi')) {
      return ndjsonResponse([
        {
          id: 'li-rapid-1',
          rated: true,
          variant: 'standard',
          speed: 'rapid',
          createdAt: liRapidTs - 360_000,
          lastMoveAt: liRapidTs,
          status: 'resign',
          winner: 'black',
          players: {
            white: { user: { id: 'rapidfoe', name: 'RapidFoe' }, rating: 1810 },
            black: { user: { id: 'wrappedaceli', name: 'WrappedAceLi' }, rating: 1960 },
          },
          opening: { eco: 'B12', name: 'Caro-Kann Defense' },
          moves: 'e4 c6 d4 d5 e5 Bf5',
          clocks: [60000, 60000, 59000, 58500, 58000, 57500],
          clock: { initial: 600, increment: 0 },
        },
        {
          id: 'li-daily-1',
          rated: true,
          variant: 'standard',
          speed: 'correspondence',
          createdAt: liDailyTs - 720_000,
          lastMoveAt: liDailyTs,
          status: 'resign',
          winner: 'white',
          players: {
            white: { user: { id: 'wrappedaceli', name: 'WrappedAceLi' }, rating: 1880 },
            black: { user: { id: 'dailyfoe', name: 'DailyFoe' }, rating: 1820 },
          },
          opening: { eco: 'C50', name: 'Italian Game' },
          moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5',
        },
      ]);
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  });
}

describe('Phase 2 Black-Box Acceptance Suite', () => {
  const originalWorker = globalThis.Worker;

  beforeEach(() => {
    (globalThis as unknown as { Worker?: typeof Worker }).Worker = undefined;
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    globalThis.Worker = originalWorker;
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('validates landing form, syncs URL params, runs full E2E worker fetch -> 7-slide story (with SVG mini-boards) -> BentoPreview -> 24h cache hit', async () => {
    const timeZone = resolveTimeZone();
    const fetchMock = buildCombinedMockFetch(timeZone);
    vi.stubGlobal('fetch', fetchMock);
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');

    const { container } = render(createElement(App));

    // 1. Landing hero, year selector (2026/2025), and detected timezone badge
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('YOUR 2026 IN 64 SQUARES.');
    expect(screen.getByTestId('timezone-badge')).toHaveTextContent(timeZone);

    const yearSelect = screen.getByTestId('select-year') as HTMLSelectElement;
    expect(Array.from(yearSelect.options).map((o) => o.value)).toEqual(['2026', '2025']);
    fireEvent.change(yearSelect, { target: { value: '2025' } });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('YOUR 2025 IN 64 SQUARES.');
    fireEvent.change(yearSelect, { target: { value: '2026' } });

    // 2. Empty form validation does NOT invoke fetch or LoadingOverlay
    fireEvent.submit(screen.getByTestId('solo-lookup-form'));
    const errAlert = screen.getByTestId('lookup-error');
    expect(errAlert).toHaveAttribute('role', 'alert');
    expect(errAlert).toHaveTextContent('Enter at least a Chess.com or Lichess username');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('loading-overlay')).toBeNull();

    // 3. Submit @-prefixed handles -> URL param sync strips '@' and sets ?cc=...&li=...&y=2026&theme=neon
    fireEvent.change(screen.getByTestId('input-chesscom'), { target: { value: '  @WrappedAce ' } });
    fireEvent.change(screen.getByTestId('input-lichess'), { target: { value: '@WrappedAceLi' } });
    fireEvent.submit(screen.getByTestId('solo-lookup-form'));

    expect(pushSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ cwView: 'story', cc: 'WrappedAce', li: 'WrappedAceLi' }),
      '',
      '/?cc=WrappedAce&li=WrappedAceLi&y=2026&theme=neon',
    );

    // 4. StoryFlow launches at Slide 1 once worker completes (flush passive effects for keydown listener)
    await waitFor(() => {
      expect(screen.getByTestId('slide-1')).toBeInTheDocument();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByTestId('loading-overlay')).toBeNull();
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');
    expect(screen.getAllByRole('tab')).toHaveLength(7);

    // Slide 1: 1. e4, unified badges, total games = 6, peak 1960 Rapid Lichess
    expect(screen.getByText('1. e4')).toBeInTheDocument();
    expect(screen.getByText('CHESS.COM @WrappedAce')).toBeInTheDocument();
    expect(screen.getByText('LICHESS @WrappedAceLi')).toBeInTheDocument();
    expect(screen.getByTestId('slide1-total-games')).toHaveTextContent('6');
    expect(screen.getByTestId('slide1-peak-rating')).toHaveTextContent('1,960');
    expect(screen.getByText(/PEAK RAPID • LICHESS/i)).toBeInTheDocument();

    // Slide 2 via Keyboard Space
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByTestId('slide-2')).toBeInTheDocument();
    expect(screen.getByTestId('slide2-total-moves')).toBeInTheDocument();
    expect(screen.getByText(/moves\/game/i)).toBeInTheDocument();
    expect(screen.getByText(/kilometers/i)).toBeInTheDocument();

    // Modifier key must be ignored
    fireEvent.keyDown(window, { key: 'ArrowRight', ctrlKey: true });
    expect(screen.getByTestId('slide-2')).toBeInTheDocument();

    // Slide 3 via ArrowRight: Time split (Bullet, Blitz, Rapid, Daily) + Color split
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('slide-3')).toBeInTheDocument();
    expect(screen.getByTestId('slide3-hours')).toBeInTheDocument();
    expect(screen.getByTestId('time-segment-bullet')).toBeInTheDocument();
    expect(screen.getByTestId('time-segment-blitz')).toBeInTheDocument();
    expect(screen.getByTestId('time-segment-rapid')).toBeInTheDocument();
    expect(screen.getByTestId('time-segment-daily')).toBeInTheDocument();
    expect(screen.getByTestId('white-split-card')).toBeInTheDocument();
    expect(screen.getByTestId('black-split-card')).toBeInTheDocument();

    // Slide 4 via right-zone tap (measured bounding box)
    const stage = screen.getByTestId('story-stage');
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
    fireEvent.click(stage, { clientX: 320 });
    expect(screen.getByTestId('slide-4')).toBeInTheDocument();
    expect(screen.getByTestId('opening-row-0')).toHaveTextContent('1. Vienna Gambit');
    expect(screen.getByTestId('most-lethal-card')).toBeInTheDocument();
    expect(screen.getByTestId('cursed-habit-card')).toBeInTheDocument();

    // Slide 4 SVG Mini-Board displays #1 signature opening (Vienna Gambit: e4 e5 Nc3 Nf6 f4 d5)
    const slide4Board = screen.getByTestId('slide4-miniboard');
    expect(slide4Board.querySelectorAll('rect[data-square]')).toHaveLength(64);
    expect(slide4Board.querySelector('[data-piece="white-N"][data-square="c3"]')).not.toBeNull();
    expect(slide4Board.querySelector('[data-piece="white-P"][data-square="f4"]')).not.toBeNull();

    // Test left tap zone (< 30%) goes back to Slide 3, then mobile swipe left advances to Slide 4 -> Slide 5
    fireEvent.click(stage, { clientX: 40 });
    expect(screen.getByTestId('slide-3')).toBeInTheDocument();

    fireEvent.touchStart(stage, { changedTouches: [{ clientX: 300, clientY: 200 }] });
    fireEvent.touchEnd(stage, { changedTouches: [{ clientX: 120, clientY: 205 }] });
    expect(screen.getByTestId('slide-4')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('story-next-btn'));
    expect(screen.getByTestId('slide-5')).toBeInTheDocument();

    // Slide 5: Giant Killer + <15 move Fastest Collapse + Inspect Crime Scene link + #FF3B30 King highlight
    expect(screen.getByTestId('giant-killer-card')).toHaveTextContent('BEAT 2045');
    expect(screen.getByTestId('giant-killer-card')).toHaveTextContent('(+325 ELO)');
    expect(screen.getByTestId('under-15-badge')).toHaveTextContent('< 15 MOVES');
    expect(screen.getByTestId('fastest-collapse-card')).toHaveTextContent('LOST IN 2 MOVES');
    const crimeLink = screen.getByTestId('inspect-crime-scene-link');
    expect(crimeLink).toHaveAttribute('href', 'https://www.chess.com/game/live/103');
    expect(crimeLink).toHaveAttribute('target', '_blank');
    expect(crimeLink).toHaveAttribute('rel', 'noopener noreferrer');

    const slide5Board = screen.getByTestId('slide5-miniboard');
    const e1Square = slide5Board.querySelector('rect[data-square="e1"]');
    expect(e1Square).toHaveAttribute('fill', '#FF3B30');
    expect(e1Square).toHaveAttribute('data-king-highlight', 'true');
    expect(slide5Board.querySelector('[data-piece="black-Q"][data-square="h4"]')).not.toBeNull();

    // Slide 6 via segment click: Daytime vs After-Midnight + Worst Tilt Spiral + One More Game
    fireEvent.click(screen.getByTestId('story-progress-5'));
    expect(screen.getByTestId('slide-6')).toBeInTheDocument();
    expect(screen.getByTestId('daytime-winrate-card')).toHaveTextContent('100%');
    expect(screen.getByTestId('midnight-winrate-card')).toHaveTextContent('0%');
    const tiltAlert = screen.getByTestId('tilt-alert-box');
    expect(tiltAlert).toHaveClass('animate-alert-border');
    expect(tiltAlert).toHaveTextContent('2 STRAIGHT LOSSES IN 5 MIN');
    expect(screen.getByTestId('one-more-game-stat')).toHaveTextContent('50%');
    expect(screen.getByTestId('one-more-game-stat')).toHaveTextContent('1 games < 60s');

    // Slide 7 via Next: Italic serif Chess Class + Unveil My Bento Card CTA
    fireEvent.click(screen.getByTestId('story-next-btn'));
    expect(screen.getByTestId('slide-7')).toBeInTheDocument();
    const archetypeHeading = screen.getByTestId('archetype-name');
    expect(archetypeHeading).toHaveClass('font-serif', 'italic');
    expect(screen.getByTestId('archetype-roast').textContent?.trim().length).toBeGreaterThan(10);

    fireEvent.click(screen.getByTestId('unveil-bento-btn'));

    // Phase 3 Bento Studio: 4 themes + Studio controls + Replay Story + Skip to Card + Back Home
    const bento = await screen.findByTestId('bento-preview', undefined, { timeout: 5000 });
    expect(bento).toHaveAttribute('data-theme', 'neon');
    expect(screen.getByTestId('bento-summary-card')).toBeInTheDocument();
    expect(screen.getByTestId('bento-ratio-btn-1-1')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('bento-copy-mode-roast')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('bento-spotlight-btn-flags_upset')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByTestId('download-png-1-1-btn')).toBeInTheDocument();
    expect(screen.getByTestId('download-png-9-16-btn')).toBeInTheDocument();
    expect(screen.getByTestId('copy-share-link-btn')).toBeInTheDocument();

    for (const id of ['editorial', 'felt', 'midnight', 'neon'] as const) {
      fireEvent.click(screen.getByTestId(`bento-theme-btn-${id}`));
      expect(bento).toHaveAttribute('data-theme', id);
      expect(screen.getByTestId('bento-summary-card')).toHaveStyle({
        backgroundColor: THEMES[id].bg,
      });
      expect(replaceSpy).toHaveBeenLastCalledWith(
        null,
        '',
        `/?cc=WrappedAce&li=WrappedAceLi&y=2026&theme=${id}`,
      );
    }

    // Replay returns to Slide 1; Skip to Card jumps straight back to BentoPreview
    fireEvent.click(screen.getByTestId('replay-story-btn'));
    expect(await screen.findByTestId('slide-1', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByTestId('story-counter')).toHaveTextContent('SLIDE 1 / 7');

    fireEvent.click(screen.getByTestId('skip-to-card-btn'));
    expect(
      await screen.findByTestId('bento-preview', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();

    // Return to Landing & re-submit same lookup -> 24h localStorage cache hit without calling fetch again!
    const fetchCallsAfterFirstRun = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByTestId('back-home-btn'));
    expect(screen.getByTestId('solo-lookup-form')).toBeInTheDocument();

    const expectedCacheKey = buildCacheKey({
      chessComUser: 'WrappedAce',
      lichessUser: 'WrappedAceLi',
      year: 2026,
      timeZone,
    });
    expect(readCachedSummary(expectedCacheKey)?.stats.totalGames).toBe(6);

    fireEvent.submit(screen.getByTestId('solo-lookup-form'));
    expect(await screen.findByTestId('slide-1', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByTestId('app-toast')).toHaveTextContent('Loaded from 24h local cache');
    expect(fetchMock).toHaveBeenCalledTimes(fetchCallsAfterFirstRun);
    expect(container.querySelector('[data-testid="loading-overlay"]')).toBeNull();
  }, 15_000);

  it('aborts in-flight worker on Cancel and surfaces zero-games-after-TZ-filtering error without caching', async () => {
    const timeZone = resolveTimeZone();

    // 1. Hanging fetch that listens to AbortSignal
    const abortMock = vi.fn<typeof fetch>((_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => {
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          },
          { once: true },
        );
      });
    });
    vi.stubGlobal('fetch', abortMock);

    render(createElement(App));

    fireEvent.change(screen.getByTestId('input-chesscom'), { target: { value: 'SlowUser' } });
    fireEvent.submit(screen.getByTestId('solo-lookup-form'));

    const overlay = await screen.findByTestId('loading-overlay');
    expect(overlay).toHaveAttribute('role', 'dialog');
    expect(screen.getByTestId('loader-clock')).toHaveTextContent('00:00.0');

    fireEvent.click(screen.getByTestId('loader-cancel-btn'));

    await waitFor(() => {
      expect(screen.queryByTestId('loading-overlay')).toBeNull();
    });
    expect(screen.getByTestId('app-toast')).toHaveTextContent('Fetch cancelled');
    expect(screen.queryByTestId('story-flow')).toBeNull();
    expect(localStorage.length).toBe(0);

    // 2. Boundary archive 2025/12 containing only a mid-Dec 2025 game (unambiguously outside 2026 in every TZ)
    const boundaryMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/boundaryuser') {
        return jsonResponse({ username: 'BoundaryUser', url: 'https://www.chess.com/member/b' });
      }
      if (url === 'https://api.chess.com/pub/player/boundaryuser/games/archives') {
        return jsonResponse({
          archives: ['https://api.chess.com/pub/player/boundaryuser/games/2025/12'],
        });
      }
      if (url.endsWith('/2025/12')) {
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/2025-only',
              end_time: Math.floor(Date.UTC(2025, 11, 15, 12, 0, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: '[UTCDate "2025.12.15"]\n[UTCTime "12:00:00"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
              white: { username: 'BoundaryUser', rating: 1500, result: 'win' },
              black: { username: 'OtherOpp', rating: 1490, result: 'resigned' },
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', boundaryMock);

    fireEvent.change(screen.getByTestId('input-chesscom'), { target: { value: 'BoundaryUser' } });
    fireEvent.submit(screen.getByTestId('solo-lookup-form'));

    const zeroErr = await screen.findByTestId('lookup-error');
    expect(zeroErr).toHaveTextContent(`No 2026 games found in ${timeZone}`);
    expect(screen.queryByTestId('story-flow')).toBeNull();
    // Must NOT write a 0-game summary to localStorage cache
    const cacheKeys = Object.keys(localStorage).filter((k) => k.startsWith(CACHE_PREFIX));
    expect(cacheKeys).toHaveLength(0);
  });

  it('hydrates URL deep links safely under React StrictMode and clears ?cc/?li when selecting a Legend despite draft inputs', async () => {
    window.history.pushState(null, '', '/?cc=@DeepHero&y=2025&theme=midnight');

    const timeZone = resolveTimeZone();
    const game2025Ts = findUtcForLocalHour(2025, 6, 10, 14, 0, timeZone);
    const dt2025 = formatUtcPgnDateAndTime(game2025Ts);
    const pgn2025 = [
      '[Event "Live Chess"]',
      `[UTCDate "${dt2025.utcDate}"]`,
      `[UTCTime "${dt2025.utcTime}"]`,
      '[TimeControl "180+0"]',
      '[Opening "Italian Game"]',
      '',
      '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0',
    ].join('\n');

    const strictFetch = vi.fn<typeof fetch>(async (input, init) => {
      // Yield a microtask so StrictMode Mount 1's cleanup cancels its task cleanly before Mount 2 completes
      await new Promise((r) => setTimeout(r, 10));
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/deephero') {
        return jsonResponse({ username: 'DeepHero', url: 'https://www.chess.com/member/deephero' });
      }
      if (url === 'https://api.chess.com/pub/player/deephero/games/archives') {
        return jsonResponse({
          archives: ['https://api.chess.com/pub/player/deephero/games/2025/07'],
        });
      }
      if (url.endsWith('/2025/07')) {
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/2025-1',
              end_time: Math.floor(game2025Ts / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: pgn2025,
              white: { username: 'DeepHero', rating: 1620, result: 'win' },
              black: { username: 'DeepOpp', rating: 1590, result: 'resigned' },
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', strictFetch);
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');

    render(createElement(StrictMode, null, createElement(App)));

    await waitFor(() => {
      expect(screen.getByTestId('slide-1')).toBeInTheDocument();
    });

    // StrictMode Mount 1's abort MUST NOT leak a spurious "Fetch cancelled" toast over Mount 2
    expect(screen.queryByText('Fetch cancelled')).toBeNull();
    expect(screen.getByText('01 // YOUR 2025 IDENTITY')).toBeInTheDocument();

    // Jump to BentoPreview and verify initial ?theme=midnight was preserved
    fireEvent.click(screen.getByTestId('skip-to-card-btn'));
    expect(
      await screen.findByTestId('bento-preview', undefined, { timeout: 5000 }),
    ).toHaveAttribute('data-theme', 'midnight');

    // Return home: draft inputs remain in form, plus add unsubmitted draft text in Lichess input
    fireEvent.click(screen.getByTestId('nav-home-btn'));
    expect((screen.getByTestId('input-chesscom') as HTMLInputElement).value).toBe('DeepHero');
    fireEvent.change(screen.getByTestId('input-lichess'), { target: { value: 'DraftLeakCheck' } });

    // All 4 Pre-Wrapped Legends render on LandingView
    expect(SAMPLE_LEGENDS).toHaveLength(4);
    for (const legend of SAMPLE_LEGENDS) {
      expect(screen.getByTestId(`legend-card-${legend.id}`)).toBeInTheDocument();
    }

    // Clicking a Legend launches Slide 1 immediately & pushes ?legend=<id> while preserving ?y & ?theme
    fireEvent.click(screen.getByTestId('legend-card-gotham'));
    expect(await screen.findByTestId('slide-1', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('GothamChess')).toBeInTheDocument();
    expect(pushSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ cwView: 'story', legendId: 'gotham' }),
      '',
      '/?legend=gotham&y=2026&theme=midnight',
    );

    // Switching theme on Legend's BentoPreview keeps ?legend=gotham and MUST NOT leak draft inputs into URL
    fireEvent.click(screen.getByTestId('skip-to-card-btn'));
    await screen.findByTestId('bento-preview', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByTestId('bento-theme-btn-felt'));
    expect(replaceSpy).toHaveBeenLastCalledWith(null, '', '/?legend=gotham&y=2026&theme=felt');

    // Browser popstate back to root '/' returns cleanly to LandingView
    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate', { state: { cwView: 'landing' } }));
    });
    expect(screen.getByTestId('solo-lookup-form')).toBeInTheDocument();
  });

  it('preserves Phase 1 tokens/SFX-muted invariants and contains no in-repo TODO.md', () => {
    // 1. Default-muted SFX invariant intact
    expect(sfx.isEnabled()).toBe(false);

    // 2. Self-hosted latin @fontsource CSS & no Google Fonts CDN in index.html
    const indexCssRaw = readWorkspaceFile('src/index.css');
    expect(indexHtmlRaw).not.toContain('https://fonts.googleapis.com');
    expect(indexHtmlRaw).not.toContain('https://fonts.gstatic.com');
    for (const pkg of [
      '@fontsource/syne/latin-700.css',
      '@fontsource/syne/latin-800.css',
      '@fontsource/space-grotesk/latin-500.css',
      '@fontsource/space-grotesk/latin-700.css',
      '@fontsource/jetbrains-mono/latin-500.css',
      '@fontsource/jetbrains-mono/latin-700.css',
      '@fontsource/instrument-serif/latin-400.css',
      '@fontsource/instrument-serif/latin-400-italic.css',
    ]) {
      expect(indexCssRaw).toContain(pkg);
    }
    for (const cssVar of ['--font-display', '--font-sans', '--font-mono', '--font-serif']) {
      expect(indexCssRaw).toContain(cssVar);
    }
    for (const hex of Object.values(PALETTE)) {
      expect(indexCssRaw.toLowerCase()).toContain(hex.toLowerCase());
    }

    // 3. No TODO.md committed or created inside d:\PROJECTS\chess_wrapped
    expect(workspaceFileExists('TODO.md')).toBe(false);
  });
});
