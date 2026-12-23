import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { BentoPreview } from '../src/components/BentoPreview';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { LandingView } from '../src/components/LandingView';
import { RivalryView } from '../src/components/RivalryView';
import { StoryFlow } from '../src/components/StoryFlow';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends';
import { computeRivalryComparison } from '../src/engine/rivalry';
import type { LegendsSnapshotFile } from '../src/types';
import { sfx } from '../src/utils/sfx';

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

function getFsAndPath() {
  const proc = (
    globalThis as {
      process?: {
        cwd: () => string;
        getBuiltinModule?: (id: string) => unknown;
      };
    }
  ).process;
  const fs = proc?.getBuiltinModule?.('node:fs') as
    | {
        existsSync: (filePath: string) => boolean;
        readFileSync: (filePath: string, encoding: string) => string;
      }
    | undefined;
  const path = proc?.getBuiltinModule?.('node:path') as
    { resolve: (...segments: string[]) => string } | undefined;
  if (!fs || !path || !proc) {
    throw new Error('node:fs / node:path builtins unavailable in test runtime');
  }
  return { fs, path, cwd: proc.cwd() };
}

function workspaceFileExists(relativePath: string): boolean {
  const { fs, path, cwd } = getFsAndPath();
  return fs.existsSync(path.resolve(cwd, relativePath));
}

function readWorkspaceFile(relativePath: string): string {
  const { fs, path, cwd } = getFsAndPath();
  return fs.readFileSync(path.resolve(cwd, relativePath), 'utf8');
}

function createAcceptanceCanvasCtx(): CanvasRenderingContext2D {
  return {
    font: '500 16px sans-serif',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: 'left',
    textBaseline: 'top',
    measureText: vi.fn((text: string) => ({
      width: text.length * 8,
      actualBoundingBoxRight: text.length * 8.5,
    })),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
}

/**
 * Encodes a valid minimal PNG signature + IHDR chunk carrying the exact canvas width/height.
 */
function buildPngBytesWithDimensions(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  // IHDR chunk length = 13
  view.setUint32(8, 13, false);
  // "IHDR"
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return bytes;
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().then((buf) => new Uint8Array(buf));
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Expected ArrayBuffer from FileReader'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsArrayBuffer(blob);
  });
}

function parsePngDimensions(bytes: Uint8Array): { isPng: boolean; width: number; height: number } {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const isPng =
    bytes.length >= 24 &&
    signature.every((b, idx) => bytes[idx] === b) &&
    bytes[12] === 0x49 &&
    bytes[13] === 0x48 &&
    bytes[14] === 0x44 &&
    bytes[15] === 0x52;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    isPng,
    width: bytes.length >= 24 ? view.getUint32(16, false) : 0,
    height: bytes.length >= 24 ? view.getUint32(20, false) : 0,
  };
}

function makePgn(params: {
  utcDate: string;
  utcTime: string;
  timeControl: string;
  opening: string;
}) {
  return [
    '[Event "Live Chess"]',
    `[UTCDate "${params.utcDate}"]`,
    `[UTCTime "${params.utcTime}"]`,
    `[TimeControl "${params.timeControl}"]`,
    `[Opening "${params.opening}"]`,
    '',
    '1. e4 {[%clk 0:02:58.0]} 1... e5 {[%clk 0:02:58.0]} 2. Nf3 {[%clk 0:02:55.0]} 2... Nc6 {[%clk 0:02:54.0]} 3. Bc4 {[%clk 0:02:51.0]} 3... Bc5 {[%clk 0:02:50.0]} 1-0',
  ].join('\n');
}

function buildPhase4MockFetch() {
  const day1Ts = Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000);
  const day2Ts = Math.floor(Date.UTC(2026, 4, 16, 15, 0, 0) / 1000);
  const day3Ts = Math.floor(Date.UTC(2026, 4, 17, 16, 0, 0) / 1000);
  const day4Ts = Math.floor(Date.UTC(2026, 4, 18, 17, 0, 0) / 1000);

  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);

    // 1. GothamChess live Legend refresh
    if (url === 'https://api.chess.com/pub/player/gothamchess') {
      return jsonResponse({
        username: 'GothamChess',
        name: 'Levy Rozman',
        url: 'https://www.chess.com/member/gothamchess',
      });
    }
    if (url === 'https://api.chess.com/pub/player/gothamchess/games/archives') {
      return jsonResponse({
        archives: ['https://api.chess.com/pub/player/gothamchess/games/2026/05'],
      });
    }
    if (url.endsWith('/gothamchess/games/2026/05')) {
      return jsonResponse({
        games: [
          {
            url: 'https://www.chess.com/game/live/4001',
            end_time: day1Ts,
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.15',
              utcTime: '14:00:00',
              timeControl: '180+0',
              opening: 'Vienna Game',
            }),
            white: { username: 'GothamChess', rating: 2710, result: 'win' },
            black: { username: 'StreamViewer', rating: 2420, result: 'resigned' },
          },
          {
            url: 'https://www.chess.com/game/live/4002',
            end_time: day2Ts,
            rated: true,
            time_class: 'rapid',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.16',
              utcTime: '15:00:00',
              timeControl: '600+0',
              opening: 'Caro-Kann Defense',
            }),
            white: { username: 'GMOpponent', rating: 2790, result: 'win' },
            black: { username: 'GothamChess', rating: 2698, result: 'resigned' },
          },
        ],
      });
    }

    // 2. SoloHero (for Solo -> Bento -> "Compare in Rivalry Mode" pre-fill)
    if (url === 'https://api.chess.com/pub/player/solohero') {
      return jsonResponse({
        username: 'SoloHero',
        name: 'Solo Hero',
        url: 'https://www.chess.com/member/solohero',
      });
    }
    if (url === 'https://api.chess.com/pub/player/solohero/games/archives') {
      return jsonResponse({
        archives: ['https://api.chess.com/pub/player/solohero/games/2026/05'],
      });
    }
    if (url.endsWith('/solohero/games/2026/05')) {
      return jsonResponse({
        games: [
          {
            url: 'https://www.chess.com/game/live/4101',
            end_time: day1Ts,
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.15',
              utcTime: '14:00:00',
              timeControl: '180+0',
              opening: 'Italian Game',
            }),
            white: { username: 'SoloHero', rating: 1920, result: 'win' },
            black: { username: 'RivalTarget', rating: 1890, result: 'resigned' },
          },
        ],
      });
    }

    // 3. AlphaCC (Chess.com-only player: plays GammaCC across bullet/blitz/rapid + CommonFoe)
    if (url === 'https://api.chess.com/pub/player/alphacc') {
      return jsonResponse({
        username: 'AlphaCC',
        name: 'Alpha CC',
        url: 'https://www.chess.com/member/alphacc',
      });
    }
    if (url === 'https://api.chess.com/pub/player/alphacc/games/archives') {
      return jsonResponse({
        archives: ['https://api.chess.com/pub/player/alphacc/games/2026/05'],
      });
    }
    if (url.endsWith('/alphacc/games/2026/05')) {
      return jsonResponse({
        games: [
          {
            url: 'https://www.chess.com/game/live/4201',
            end_time: day1Ts,
            rated: true,
            time_class: 'bullet',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.15',
              utcTime: '14:00:00',
              timeControl: '60+0',
              opening: 'Sicilian Defense',
            }),
            white: { username: 'AlphaCC', rating: 2050, result: 'win' },
            black: { username: 'GammaCC', rating: 1980, result: 'timeout' },
          },
          {
            url: 'https://www.chess.com/game/live/4202',
            end_time: day2Ts,
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.16',
              utcTime: '15:00:00',
              timeControl: '180+0',
              opening: 'Italian Game',
            }),
            white: { username: 'GammaCC', rating: 1985, result: 'agreed' },
            black: { username: 'AlphaCC', rating: 2048, result: 'agreed' },
          },
          {
            url: 'https://www.chess.com/game/live/4203',
            end_time: day3Ts,
            rated: true,
            time_class: 'rapid',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.17',
              utcTime: '16:00:00',
              timeControl: '600+0',
              opening: 'Sicilian Defense',
            }),
            white: { username: 'AlphaCC', rating: 2035, result: 'resigned' },
            black: { username: 'GammaCC', rating: 2005, result: 'win' },
          },
          {
            url: 'https://www.chess.com/game/live/4204',
            end_time: day4Ts,
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.18',
              utcTime: '17:00:00',
              timeControl: '180+0',
              opening: 'Sicilian Defense',
            }),
            white: { username: 'AlphaCC', rating: 2060, result: 'win' },
            black: { username: 'CommonFoe', rating: 1850, result: 'resigned' },
          },
        ],
      });
    }

    // 4. GammaCC (same-platform opponent of AlphaCC + also beat CommonFoe)
    if (url === 'https://api.chess.com/pub/player/gammacc') {
      return jsonResponse({
        username: 'GammaCC',
        name: 'Gamma CC',
        url: 'https://www.chess.com/member/gammacc',
      });
    }
    if (url === 'https://api.chess.com/pub/player/gammacc/games/archives') {
      return jsonResponse({
        archives: ['https://api.chess.com/pub/player/gammacc/games/2026/05'],
      });
    }
    if (url.endsWith('/gammacc/games/2026/05')) {
      return jsonResponse({
        games: [
          {
            url: 'https://www.chess.com/game/live/4201',
            end_time: day1Ts,
            rated: true,
            time_class: 'bullet',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.15',
              utcTime: '14:00:00',
              timeControl: '60+0',
              opening: 'Sicilian Defense',
            }),
            white: { username: 'AlphaCC', rating: 2050, result: 'win' },
            black: { username: 'GammaCC', rating: 1980, result: 'timeout' },
          },
          {
            url: 'https://www.chess.com/game/live/4202',
            end_time: day2Ts,
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.16',
              utcTime: '15:00:00',
              timeControl: '180+0',
              opening: 'Italian Game',
            }),
            white: { username: 'GammaCC', rating: 1985, result: 'agreed' },
            black: { username: 'AlphaCC', rating: 2048, result: 'agreed' },
          },
          {
            url: 'https://www.chess.com/game/live/4203',
            end_time: day3Ts,
            rated: true,
            time_class: 'rapid',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.17',
              utcTime: '16:00:00',
              timeControl: '600+0',
              opening: 'Sicilian Defense',
            }),
            white: { username: 'AlphaCC', rating: 2035, result: 'resigned' },
            black: { username: 'GammaCC', rating: 2005, result: 'win' },
          },
          {
            url: 'https://www.chess.com/game/live/4205',
            end_time: day4Ts + 3600,
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: makePgn({
              utcDate: '2026.05.18',
              utcTime: '18:00:00',
              timeControl: '180+0',
              opening: 'French Defense',
            }),
            white: { username: 'GammaCC', rating: 2015, result: 'win' },
            black: { username: 'CommonFoe', rating: 1840, result: 'resigned' },
          },
        ],
      });
    }

    // 5. BetaLi (Lichess-only player for cross-platform showdown)
    if (url === 'https://lichess.org/api/user/BetaLi') {
      return jsonResponse({ id: 'betali', username: 'BetaLi' });
    }
    if (url.startsWith('https://lichess.org/api/games/user/BetaLi')) {
      return ndjsonResponse([
        {
          id: 'li-beta-1',
          rated: true,
          variant: 'standard',
          speed: 'blitz',
          createdAt: day1Ts * 1000 - 120_000,
          lastMoveAt: day1Ts * 1000,
          status: 'resign',
          winner: 'white',
          players: {
            white: { user: { id: 'betali', name: 'BetaLi' }, rating: 2110 },
            black: { user: { id: 'lichessfoe', name: 'LichessFoe' }, rating: 1990 },
          },
          opening: { eco: 'B20', name: 'Sicilian Defense' },
          moves: 'e4 c5 Nf3 d6 d4 cxd4',
        },
      ]);
    }

    throw new Error(`Unexpected fetch URL: ${url}`);
  });
}

describe('Phase 4 Black-Box Acceptance Suite', () => {
  const originalWorker = globalThis.Worker;
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    (globalThis as unknown as { Worker?: typeof Worker }).Worker = undefined;
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    cleanup();
    globalThis.Worker = originalWorker;
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    }
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('verifies LEGENDS_SNAPSHOT, SVG avatars, < 100ms LandingView & Legend launch benchmarks, and Sample vs. Live refresh flow', async () => {
    // 1. Single-source LEGENDS_SNAPSHOT (no duplicate public/data/legends.json) & SVG avatars on disk
    expect(workspaceFileExists('public/data/legends.json')).toBe(false);
    const legendsSnapshot: LegendsSnapshotFile = LEGENDS_SNAPSHOT;
    expect(legendsSnapshot.version).toBe(1);
    expect(legendsSnapshot.seasonYear).toBe(2026);
    expect(legendsSnapshot.legends.map((l) => l.id)).toEqual([
      'hikaru',
      'gotham',
      'magnus',
      'rosen',
    ]);
    expect(SAMPLE_LEGENDS.map((l) => l.id)).toEqual(['hikaru', 'gotham', 'magnus', 'rosen']);

    const maxAllowedTimestamp = Date.UTC(2026, 11, 10);
    expect(Date.parse(legendsSnapshot.generatedAt)).toBeLessThanOrEqual(maxAllowedTimestamp);

    for (const legend of SAMPLE_LEGENDS) {
      expect(legend.source).toBe('demo_snapshot');
      expect(legend.stats.dataSource).toBe('demo_snapshot');
      expect(Date.parse(legend.verifiedAt)).toBeLessThanOrEqual(maxAllowedTimestamp);
      expect(legend.stats.fastestCollapse?.url).toBe('#');
      expect(legend.stats.year).toBe(2026);
      expect(legend.stats.isLegend).toBe(true);
      const avatarPath = `public/avatars/${legend.id}.svg`;
      expect(workspaceFileExists(avatarPath)).toBe(true);
      const svgRaw = readWorkspaceFile(avatarPath);
      expect(svgRaw).toContain('<svg');
      expect(svgRaw).toContain('viewBox="0 0 96 96"');
    }

    // 2. Benchmark warm LandingView synchronous render of all 4 legend cards (< 100ms)
    const warmLandingProps = {
      chessComInput: '',
      lichessInput: '',
      seasonYear: 2026 as const,
      timeZone: 'America/New_York',
      errorMessage: null,
      isLoading: false,
      onChessComChange: vi.fn(),
      onLichessChange: vi.fn(),
      onSeasonYearChange: vi.fn(),
      onSubmit: vi.fn(),
      onSelectLegend: vi.fn(),
      onSelectLegendBento: vi.fn(),
      onRefreshLegend: vi.fn(),
    };
    render(createElement(LandingView, warmLandingProps));
    cleanup();

    const renderSamples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const tRenderStart = performance.now();
      render(createElement(LandingView, warmLandingProps));
      renderSamples.push(performance.now() - tRenderStart);
      if (i < 4) {
        cleanup();
      }
    }
    const medianRenderMs = [...renderSamples].sort((a, b) => a - b)[2];
    expect(medianRenderMs).toBeLessThan(100);
    for (const legend of SAMPLE_LEGENDS) {
      expect(screen.getByTestId(`legend-card-${legend.id}`)).toBeInTheDocument();
    }
    cleanup();

    // 3. Full App: Sample vs. Live indicator, instant Slide 1 (< 100ms), instant Bento (< 100ms), and Live Refresh
    const fetchMock = buildPhase4MockFetch();
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('legends-source-indicator')).toHaveTextContent('DEMO SNAPSHOT');
    for (const legend of SAMPLE_LEGENDS) {
      expect(screen.getByTestId(`legend-source-badge-${legend.id}`)).toHaveTextContent(
        'DEMO • ILLUSTRATIVE',
      );
    }

    // Warm up lazy StoryFlow & BentoPreview React trees once in jsdom before timing instant launches
    fireEvent.click(screen.getByTestId('legend-card-rosen'));
    fireEvent.click(await screen.findByTestId('skip-to-card-btn', undefined, { timeout: 5000 }));
    await screen.findByTestId('bento-preview', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByTestId('nav-home-btn'));

    // Instant launch into Slide 1 (< 100ms)
    const tSlideStart = performance.now();
    fireEvent.click(screen.getByTestId('legend-card-hikaru'));
    const slideElapsedMs = performance.now() - tSlideStart;
    expect(slideElapsedMs).toBeLessThan(100);
    expect(screen.getByTestId('slide-1')).toBeInTheDocument();
    expect(screen.getByTestId('story-demo-banner')).toHaveTextContent(
      'DEMO SNAPSHOT • ILLUSTRATIVE DATA',
    );
    expect(screen.getByText('Hikaru Nakamura')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    // Slide 5 on demo legend must NOT render "Inspect Crime Scene" link
    fireEvent.click(screen.getByTestId('story-progress-4'));
    expect(screen.getByTestId('slide-5')).toBeInTheDocument();
    expect(screen.queryByTestId('inspect-crime-scene-link')).toBeNull();

    // Return home and instant synchronous launch into direct Bento Card (zero loading overlay or network fetch)
    fireEvent.click(screen.getByTestId('nav-home-btn'));
    fireEvent.click(screen.getByTestId('legend-bento-magnus'));
    expect(screen.queryByTestId('loading-overlay')).not.toBeInTheDocument();
    expect(screen.getByTestId('bento-preview')).toBeInTheDocument();
    expect(screen.getByTestId('bento-demo-badge')).toHaveTextContent('DEMO SNAPSHOT');
    expect(screen.getByTestId('bento-summary-card')).toHaveTextContent(
      '@MagnusCarlsen • @DrNykterstein',
    );
    expect(screen.getByTestId('bento-summary-card')).toHaveTextContent('The Endgame Grinder');
    expect(fetchMock).not.toHaveBeenCalled();

    // Return home and trigger live refresh on GothamChess via mocked worker
    fireEvent.click(screen.getByTestId('nav-home-btn'));
    fireEvent.click(screen.getByTestId('legend-refresh-gotham'));

    await waitFor(() => {
      expect(screen.getByTestId('legend-source-badge-gotham')).toHaveTextContent('LIVE • 2026');
    });
    expect(screen.getByTestId('legends-source-indicator')).toHaveTextContent('LIVE: 1/4 REFRESHED');
    expect(screen.getByTestId('app-toast')).toHaveTextContent(
      'Refreshed GothamChess live 2026 stats!',
    );
    expect(screen.getByTestId('legend-card-gotham')).toHaveTextContent('2 GAMES');

    // Launch refreshed Legend into Slide 1 and verify live count persists without demo banner
    fireEvent.click(screen.getByTestId('legend-card-gotham'));
    expect(screen.getByTestId('slide-1')).toBeInTheDocument();
    expect(screen.queryByTestId('story-demo-banner')).toBeNull();
    expect(screen.getByTestId('slide1-total-games')).toHaveTextContent('2');
  }, 15_000);

  it('executes 2-Player Rivalry Mode E2E: Navbar, Solo Bento pre-fill, Quick Demos, cross-platform & same-platform H2H, Mutual Victims, and all 5 cards', async () => {
    const fetchMock = buildPhase4MockFetch();
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));

    // 1. Solo lookup -> Bento Studio -> "Compare in Rivalry Mode" pre-fills Corner A
    fireEvent.change(screen.getByTestId('input-chesscom'), { target: { value: 'SoloHero' } });
    fireEvent.submit(screen.getByTestId('solo-lookup-form'));
    await waitFor(() => {
      expect(screen.getByTestId('slide-1')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('skip-to-card-btn'));
    expect(
      await screen.findByTestId('bento-preview', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('compare-rivalry-btn'));
    expect(
      await screen.findByTestId('rivalry-view', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect((screen.getByTestId('riv-p1-chesscom') as HTMLInputElement).value).toBe('SoloHero');
    expect(screen.getByTestId('nav-rivalry-btn')).toHaveAttribute('aria-current', 'page');

    // 2. Toggle Navbar Solo <-> 2P Rivalry
    fireEvent.click(screen.getByTestId('nav-solo-btn'));
    expect(screen.getByTestId('solo-lookup-form')).toBeInTheDocument();
    expect(screen.getByTestId('nav-solo-btn')).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByTestId('nav-rivalry-btn'));
    expect(
      await screen.findByTestId('rivalry-view', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('nav-rivalry-btn')).not.toHaveTextContent('Phase 4');

    // 3. Quick Demos: Hikaru vs GothamChess & Magnus vs Hikaru
    const callsBeforeDemos = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByTestId('rivalry-demo-hikaru-gotham'));
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeDemos);

    expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('18 – 1 – 2');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('6 – 0 – 0');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('12 – 1 – 2');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('0 – 0 – 0');

    const compatText = screen.getByTestId('rivalry-compatibility-score').textContent ?? '';
    const chaosText = screen.getByTestId('rivalry-chaos-score').textContent ?? '';
    const compatNum = Number.parseInt(compatText, 10);
    const chaosNum = Number.parseInt(chaosText, 10);
    expect(compatNum).toBeGreaterThanOrEqual(0);
    expect(compatNum).toBeLessThanOrEqual(100);
    expect(chaosNum).toBeGreaterThanOrEqual(0);
    expect(chaosNum).toBeLessThanOrEqual(100);

    expect(screen.getByTestId('rivalry-mutual-opponents')).toHaveTextContent('MUTUAL VICTIMS');
    expect(screen.getByTestId('rivalry-card-volume-elo')).toHaveTextContent('VOLUME & PEAK ELO');
    expect(screen.getByTestId('rivalry-card-midnight-tilt')).toHaveTextContent(
      'WHO TILTS HARDER AFTER MIDNIGHT?',
    );
    expect(screen.getByTestId('rivalry-card-flag-kings')).toHaveTextContent(
      'WHO FLAGS MORE OPPONENTS?',
    );
    expect(screen.getByTestId('rivalry-card-opening-clash')).toHaveTextContent('OPENING CLASH');
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent(
      'DEMO SNAPSHOT • ILLUSTRATIVE MATCHUP',
    );
    expect(screen.getByTestId('rivalry-card-verdict')).toHaveTextContent(
      'DEMO RIVALRY VERDICT (ILLUSTRATIVE)',
    );

    fireEvent.click(screen.getByTestId('riv-swap-btn'));
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('2 – 1 – 18');

    fireEvent.click(screen.getByTestId('rivalry-demo-magnus-hikaru'));
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('14 – 5 – 11');

    // 4. Cross-Platform Corner A (Chess.com-only) vs Corner B (Lichess-only)
    fireEvent.change(screen.getByTestId('riv-p1-chesscom'), { target: { value: 'AlphaCC' } });
    fireEvent.change(screen.getByTestId('riv-p1-lichess'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('riv-p2-lichess'), { target: { value: 'BetaLi' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('CROSS-PLATFORM MATCHUP');
    });
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent(
      '0 DIRECT MATCHES IN 2026 — VIRTUAL SHOWDOWN',
    );
    expect(screen.getByTestId('rivalry-card-midnight-tilt')).not.toHaveTextContent('null%');

    // 5. Same-Platform Live H2H (AlphaCC vs GammaCC) with Format Split + Mutual Victims
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: 'GammaCC' } });
    fireEvent.change(screen.getByTestId('riv-p2-lichess'), { target: { value: '' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent(
        'DIRECT 2026 HEAD-TO-HEAD DETECTED',
      );
    });
    expect(screen.getByTestId('rivalry-card-verdict')).toHaveTextContent(
      'OFFICIAL RIVALRY VERDICT',
    );
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('1 – 1 – 1');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('1 – 0 – 0');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('0 – 1 – 0');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('0 – 0 – 1');
    expect(screen.getByTestId('rivalry-mutual-opponents')).toHaveTextContent('1 MUTUAL VICTIMS');
    expect(screen.getByTestId('rivalry-mutual-opponents')).toHaveTextContent('@CommonFoe');
  }, 15_000);

  it('exports valid 1:1 (1080x1080) and 9:16 (1080x1920) Rivalry Fight Poster PNGs and preserves workspace hygiene', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      createAcceptanceCanvasCtx(),
    );

    const capturedCanvasDimensions: Array<{ width: number; height: number }> = [];
    HTMLCanvasElement.prototype.toBlob = vi.fn(function (
      this: HTMLCanvasElement,
      cb: BlobCallback,
      type?: string,
    ) {
      capturedCanvasDimensions.push({ width: this.width, height: this.height });
      const pngBytes = buildPngBytesWithDimensions(this.width, this.height);
      const buffer = pngBytes.buffer.slice(
        pngBytes.byteOffset,
        pngBytes.byteOffset + pngBytes.byteLength,
      ) as ArrayBuffer;
      cb(new Blob([buffer], { type: type || 'image/png' }));
    });

    const exportedBlobs: Blob[] = [];
    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) {
        exportedBlobs.push(obj);
      }
      return `blob:rivalry-acceptance-${exportedBlobs.length}`;
    });
    URL.revokeObjectURL = vi.fn();

    const downloads: Array<{ filename: string; href: string }> = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push({ filename: this.download, href: this.href });
    });

    render(createElement(App));
    fireEvent.click(screen.getByTestId('nav-rivalry-btn'));
    fireEvent.click(
      await screen.findByTestId('rivalry-demo-hikaru-gotham', undefined, { timeout: 5000 }),
    );
    expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('rivalry-theme-btn-editorial'));
    expect(screen.getByTestId('rivalry-theme-btn-editorial')).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // 1:1 Export (1080x1080)
    fireEvent.click(screen.getByTestId('rivalry-export-1-1-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('app-toast')).toHaveTextContent(
        'Exported 1:1 Fight Poster (1080×1080)',
      );
    });

    // 9:16 Export (1080x1920)
    fireEvent.click(screen.getByTestId('rivalry-export-9-16-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('app-toast')).toHaveTextContent(
        'Exported 9:16 Fight Poster (1080×1920)',
      );
    });

    expect(capturedCanvasDimensions).toEqual([
      { width: 1080, height: 1080 },
      { width: 1080, height: 1920 },
    ]);
    expect(exportedBlobs).toHaveLength(2);
    expect(downloads).toHaveLength(2);

    const png11 = parsePngDimensions(await readBlobBytes(exportedBlobs[0]));
    expect(exportedBlobs[0].type).toBe('image/png');
    expect(png11).toEqual({ isPng: true, width: 1080, height: 1080 });
    expect(downloads[0].filename).toBe('chess-rivalry-hikaru-nakamura-vs-gothamchess-2026-1x1.png');

    const png916 = parsePngDimensions(await readBlobBytes(exportedBlobs[1]));
    expect(exportedBlobs[1].type).toBe('image/png');
    expect(png916).toEqual({ isPng: true, width: 1080, height: 1920 });
    expect(downloads[1].filename).toBe(
      'chess-rivalry-hikaru-nakamura-vs-gothamchess-2026-9x16.png',
    );

    // Repo hygiene: TODO.md must not exist in workspace root
    expect(workspaceFileExists('TODO.md')).toBe(false);
  }, 15_000);

  it('supports ?legend= deep-link hydration, popstate Back/Forward, NotFoundView, ErrorBoundary reset, truncation banners, partial warnings, and favicon/SEO assets', async () => {
    // 1. Favicon / Manifest / SEO static assets exist on disk
    for (const asset of [
      'public/favicon.svg',
      'public/favicon.ico',
      'public/apple-touch-icon.png',
      'public/manifest.webmanifest',
      'public/robots.txt',
      'public/sitemap.xml',
    ]) {
      expect(workspaceFileExists(asset), `${asset} must exist`).toBe(true);
    }

    // 2. ?legend=hikaru deep-link hydrates directly into StoryFlow without fetching, and popstate toggles views
    window.history.pushState(null, '', '/?legend=hikaru&y=2026&theme=editorial');
    render(createElement(App));
    expect(await screen.findByTestId('slide-1', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('Hikaru Nakamura')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('skip-to-card-btn'));
    expect(
      await screen.findByTestId('bento-preview', undefined, { timeout: 5000 }),
    ).toHaveAttribute('data-theme', 'editorial');

    act(() => {
      window.history.replaceState(null, '', '/?legend=hikaru&y=2026&theme=editorial');
      window.dispatchEvent(
        new PopStateEvent('popstate', { state: { cwView: 'story', legendId: 'hikaru' } }),
      );
    });
    expect(await screen.findByTestId('slide-1', undefined, { timeout: 5000 })).toBeInTheDocument();
    cleanup();

    // 3. Unknown pathname renders NotFoundView instead of soft-404 LandingView, and Return Home restores '/'
    window.history.pushState(null, '', '/nonexistent-board-404');
    render(createElement(App));
    expect(
      await screen.findByTestId('not-found-view', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('solo-lookup-form')).toBeNull();

    fireEvent.click(screen.getByTestId('not-found-home-btn'));
    expect(screen.getByTestId('solo-lookup-form')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    cleanup();

    // 4. ErrorBoundary catches render crashes and clears cw_* localStorage keys on Clear Cache & Reload
    localStorage.setItem('cw_summary_v1:test', '{"broken":true}');
    localStorage.setItem('unrelated_key', 'keep-me');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onReset = vi.fn();

    function CrashingChild(): null {
      throw new Error('Synthetic render crash');
    }

    render(createElement(ErrorBoundary, { onReset }, createElement(CrashingChild)));
    expect(screen.getByTestId('error-boundary-fallback')).toBeInTheDocument();
    expect(screen.getByText('Synthetic render crash')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('error-boundary-reset-btn'));
    expect(localStorage.getItem('cw_summary_v1:test')).toBeNull();
    expect(localStorage.getItem('unrelated_key')).toBe('keep-me');
    expect(onReset).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
    cleanup();

    // 5. Truncation warning banner renders across StoryFlow, BentoPreview, and RivalryView when truncated=true
    const truncatedStats = {
      ...structuredClone(SAMPLE_LEGENDS[0].stats),
      isLegend: false,
      truncated: true,
      truncationLimit: 10000,
    };

    render(
      createElement(StoryFlow, {
        stats: truncatedStats,
        currentSlide: 0,
        onSlideChange: vi.fn(),
        onComplete: vi.fn(),
      }),
    );
    expect(screen.getByTestId('truncation-warning-banner')).toHaveTextContent('10,000');
    cleanup();

    render(
      createElement(BentoPreview, {
        stats: truncatedStats,
        themeId: 'neon',
        onSelectTheme: vi.fn(),
        onReplayStory: vi.fn(),
        onBackHome: vi.fn(),
      }),
    );
    expect(screen.getByTestId('truncation-warning-banner')).toHaveTextContent('10,000');
    cleanup();

    const comparison = computeRivalryComparison({
      year: 2026,
      p1: { stats: truncatedStats, opponents: [], source: 'live' },
      p2: {
        stats: { ...structuredClone(SAMPLE_LEGENDS[1].stats), isLegend: false },
        opponents: [],
        source: 'live',
      },
    });
    render(
      createElement(RivalryView, {
        p1ChessCom: 'Hikaru',
        p1Lichess: '',
        p2ChessCom: 'GothamChess',
        p2Lichess: '',
        year: 2026,
        themeId: 'neon',
        comparison,
        errorMessage: null,
        isLoading: false,
        onP1ChessComChange: vi.fn(),
        onP1LichessChange: vi.fn(),
        onP2ChessComChange: vi.fn(),
        onP2LichessChange: vi.fn(),
        onYearChange: vi.fn(),
        onSelectTheme: vi.fn(),
        onSwapPlayers: vi.fn(),
        onSubmit: vi.fn(),
        onLoadDemo: vi.fn(),
      }),
    );
    expect(screen.getByTestId('truncation-warning-banner')).toHaveTextContent('10,000');
    cleanup();

    // 6. Partial-platform failure in dual-handle lookup surfaces amber warning toast
    window.history.pushState(null, '', '/');
    const partialFetch = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/solohero') {
        return jsonResponse({
          username: 'SoloHero',
          name: 'Solo Hero',
          url: 'https://www.chess.com/member/solohero',
        });
      }
      if (url === 'https://api.chess.com/pub/player/solohero/games/archives') {
        return jsonResponse({
          archives: ['https://api.chess.com/pub/player/solohero/games/2026/05'],
        });
      }
      if (url.endsWith('/solohero/games/2026/05')) {
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/4101',
              end_time: Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000),
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: makePgn({
                utcDate: '2026.05.15',
                utcTime: '14:00:00',
                timeControl: '180+0',
                opening: 'Italian Game',
              }),
              white: { username: 'SoloHero', rating: 1920, result: 'win' },
              black: { username: 'RivalTarget', rating: 1890, result: 'resigned' },
            },
          ],
        });
      }
      if (url.startsWith('https://lichess.org/')) {
        return new Response('Not Found', { status: 404 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', partialFetch);

    render(createElement(App));
    fireEvent.change(screen.getByTestId('input-chesscom'), { target: { value: 'SoloHero' } });
    fireEvent.change(screen.getByTestId('input-lichess'), { target: { value: 'MissingLi' } });
    fireEvent.submit(screen.getByTestId('solo-lookup-form'));

    await waitFor(() => {
      expect(screen.getByTestId('slide-1')).toBeInTheDocument();
    });
    expect(screen.getByTestId('app-toast')).toHaveTextContent(/showing Chess\.com results only/i);
  });
});
