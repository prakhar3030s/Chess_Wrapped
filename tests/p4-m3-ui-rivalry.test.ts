import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { LandingView } from '../src/components/LandingView.js';
import { Navbar } from '../src/components/Navbar.js';
import { RivalryView } from '../src/components/RivalryView.js';
import { buildCacheKey, readCachedSummary } from '../src/data/cache.js';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends.js';
import { computeRivalryComparison } from '../src/engine/rivalry.js';
import { exportBentoPng } from '../src/export/bentoCanvasExporter.js';
import { THEMES } from '../src/themes/tokens.js';
import type { ChessWrappedStats } from '../src/types/index.js';
import { sfx } from '../src/utils/sfx.js';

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

function createCanvasCtx(): CanvasRenderingContext2D {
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

function makePlayerPgn(opening: string): string {
  return [
    '[Event "Live Chess"]',
    '[UTCDate "2026.05.10"]',
    '[UTCTime "14:00:00"]',
    '[TimeControl "180+0"]',
    `[Opening "${opening}"]`,
    '',
    '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0',
  ].join('\n');
}

describe('P4-M3: Legends UI, Navbar Active Mode, Bento->Rivalry Pre-fill, RivalryView & App Integration', () => {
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

  it('Navbar renders activeMode solo vs rivalry cleanly without Phase 4 badge', () => {
    const onGoHome = vi.fn();
    const onRivalryClick = vi.fn();

    const { rerender } = render(
      createElement(Navbar, {
        year: 2026,
        sfxEnabled: false,
        onToggleSfx: vi.fn(),
        onGoHome,
        onRivalryClick,
        activeMode: 'solo',
      }),
    );

    const soloBtn = screen.getByTestId('nav-solo-btn');
    const rivBtn = screen.getByTestId('nav-rivalry-btn');
    expect(soloBtn).toHaveAttribute('aria-current', 'page');
    expect(rivBtn).not.toHaveAttribute('aria-current');
    expect(rivBtn).not.toHaveTextContent('Phase 4');

    fireEvent.click(rivBtn);
    expect(onRivalryClick).toHaveBeenCalledTimes(1);

    rerender(
      createElement(Navbar, {
        year: 2026,
        sfxEnabled: false,
        onToggleSfx: vi.fn(),
        onGoHome,
        onRivalryClick,
        activeMode: 'rivalry',
      }),
    );

    expect(screen.getByTestId('nav-rivalry-btn')).toHaveAttribute('aria-current', 'page');
    expect(screen.getByTestId('nav-solo-btn')).not.toHaveAttribute('aria-current');
  });

  it('LandingView renders avatar img, Sample vs Live indicator, direct Bento launch, and Refresh Live concurrency guard', () => {
    const onSelectLegend = vi.fn();
    const onSelectLegendBento = vi.fn();
    const onRefreshLegend = vi.fn();

    const { rerender } = render(
      createElement(LandingView, {
        chessComInput: '',
        lichessInput: '',
        seasonYear: 2026,
        timeZone: 'America/New_York',
        errorMessage: null,
        isLoading: false,
        onChessComChange: vi.fn(),
        onLichessChange: vi.fn(),
        onSeasonYearChange: vi.fn(),
        onSubmit: vi.fn(),
        onSelectLegend,
        onSelectLegendBento,
        onRefreshLegend,
      }),
    );

    expect(screen.getByTestId('legends-source-indicator')).toHaveTextContent('DEMO SNAPSHOT');

    for (const legend of SAMPLE_LEGENDS) {
      const cardBtn = screen.getByTestId(`legend-card-${legend.id}`);
      const img = cardBtn.querySelector('img');
      expect(img).not.toBeNull();
      expect(img).toHaveAttribute('src', `/avatars/${legend.id}.svg`);
      expect(screen.getByTestId(`legend-source-badge-${legend.id}`)).toHaveTextContent(
        'DEMO • ILLUSTRATIVE',
      );
      expect(screen.getByTestId(`legend-bento-${legend.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`legend-refresh-${legend.id}`)).not.toBeDisabled();
    }

    fireEvent.click(screen.getByTestId('legend-bento-gotham'));
    expect(onSelectLegendBento).toHaveBeenCalledWith(SAMPLE_LEGENDS[1]);
    expect(onSelectLegend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('legend-refresh-hikaru'));
    expect(onRefreshLegend).toHaveBeenCalledWith('hikaru');

    rerender(
      createElement(LandingView, {
        chessComInput: '',
        lichessInput: '',
        seasonYear: 2026,
        timeZone: 'America/New_York',
        errorMessage: null,
        isLoading: false,
        onChessComChange: vi.fn(),
        onLichessChange: vi.fn(),
        onSeasonYearChange: vi.fn(),
        onSubmit: vi.fn(),
        onSelectLegend,
        legendSources: { hikaru: { source: 'live', verifiedAt: '2026-12-09T12:00:00.000Z' } },
        refreshingLegendId: 'hikaru',
        onSelectLegendBento,
        onRefreshLegend,
      }),
    );

    expect(screen.getByTestId('legends-source-indicator')).toHaveTextContent('LIVE: 1/4 REFRESHED');
    expect(screen.getByTestId('legend-source-badge-hikaru')).toHaveTextContent('LIVE • 2026');
    expect(screen.getByTestId('legend-refresh-hikaru')).toHaveTextContent('Refreshing…');
    expect(screen.getByTestId('legend-refresh-hikaru')).toBeDisabled();
    expect(screen.getByTestId('legend-refresh-magnus')).toBeDisabled();
  });

  it('App handles direct Legend Bento launch (< 100ms), live Legend refresh success + error fallback, and Bento->Rivalry pre-fill', async () => {
    const endTs = Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000);
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      // GothamChess live refresh succeeds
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
              url: 'https://www.chess.com/game/live/9001',
              end_time: endTs,
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: makePlayerPgn('Vienna Game'),
              white: { username: 'GothamChess', rating: 2725, result: 'win' },
              black: { username: 'Hikaru', rating: 3320, result: 'resigned' },
            },
          ],
        });
      }
      // Eric Rosen live refresh fails (404 / upstream error)
      if (url.includes('imrosen') || url.includes('EricRosen')) {
        return jsonResponse({ message: 'Upstream down' }, 500);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));

    // 1. Direct Bento Card launch from LandingView synchronously (zero fetch / LoadingOverlay)
    fireEvent.click(screen.getByTestId('legend-bento-hikaru'));
    expect(
      await screen.findByTestId('bento-preview', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('bento-demo-badge')).toHaveTextContent('DEMO SNAPSHOT');
    expect(screen.queryByTestId('loading-overlay')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('compare-rivalry-btn')).not.toHaveTextContent('Phase 4');

    // 2. Compare in Rivalry Mode pre-fills Corner A from Legend stats
    fireEvent.click(screen.getByTestId('compare-rivalry-btn'));
    expect(
      await screen.findByTestId('rivalry-view', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect((screen.getByTestId('riv-p1-chesscom') as HTMLInputElement).value).toBe('Hikaru');
    expect((screen.getByTestId('riv-p1-lichess') as HTMLInputElement).value).toBe('GMHikaru');
    expect(window.location.search).toContain('mode=rivalry');

    // 3. Return to Solo home clears mode=rivalry
    fireEvent.click(screen.getByTestId('nav-solo-btn'));
    expect(screen.getByTestId('solo-lookup-form')).toBeInTheDocument();
    expect(window.location.search).not.toContain('mode=rivalry');

    // 4. Refresh GothamChess live -> flips badge to LIVE • 2026 & caches to localStorage
    fireEvent.click(screen.getByTestId('legend-refresh-gotham'));
    await waitFor(() => {
      expect(screen.getByTestId('legend-source-badge-gotham')).toHaveTextContent('LIVE • 2026');
    });
    expect(screen.getByTestId('legends-source-indicator')).toHaveTextContent('LIVE: 1/4 REFRESHED');
    expect(screen.getByTestId('legend-card-gotham')).toHaveTextContent('1 GAMES');

    const gothamCacheKey = buildCacheKey({
      chessComUser: 'GothamChess',
      year: 2026,
      timeZone: 'America/New_York',
    });
    expect(readCachedSummary(gothamCacheKey)?.stats.totalGames).toBe(1);

    // 5. Refresh Eric Rosen fails -> keeps sample intact & shows error toast
    fireEvent.click(screen.getByTestId('legend-refresh-rosen'));
    await waitFor(() => {
      expect(screen.getByTestId('app-toast')).toHaveTextContent('Live refresh failed');
    });
    expect(screen.getByTestId('legend-source-badge-rosen')).toHaveTextContent(
      'DEMO • ILLUSTRATIVE',
    );

    // 6. Live-refreshed Gotham Bento card must NOT show DEMO SNAPSHOT badge
    fireEvent.click(screen.getByTestId('legend-bento-gotham'));
    expect(
      await screen.findByTestId('bento-preview', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('bento-demo-badge')).toBeNull();
  });

  it('RivalryView Quick Demos, Swap button, cross-platform badge, null midnight & empty openings guards, and 1:1 / 9:16 export concurrency lock', async () => {
    // 1. Test App Quick Demos + Swap (synchronous computation < 100ms, zero fetch)
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchSpy);

    const tComputeStart = performance.now();
    const demoComp = computeRivalryComparison({
      year: 2026,
      p1: {
        stats: SAMPLE_LEGENDS[0].stats,
        opponents: SAMPLE_LEGENDS[0].opponents,
        source: 'legend',
      },
      p2: {
        stats: SAMPLE_LEGENDS[1].stats,
        opponents: SAMPLE_LEGENDS[1].opponents,
        source: 'legend',
      },
    });
    expect(performance.now() - tComputeStart).toBeLessThan(100);
    expect(demoComp.h2h.p1Wins).toBe(18);

    render(createElement(App));
    fireEvent.click(screen.getByTestId('nav-rivalry-btn'));
    expect(
      await screen.findByTestId('rivalry-view', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('rivalry-demo-hikaru-gotham'));
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('loading-overlay')).toBeNull();

    const results = screen.getByTestId('rivalry-results');
    expect(results).toBeInTheDocument();
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent(
      'DEMO SNAPSHOT • ILLUSTRATIVE MATCHUP',
    );
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('18 – 1 – 2');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('6 – 0 – 0');
    expect(screen.getByTestId('rivalry-format-split')).toHaveTextContent('12 – 1 – 2');
    expect(screen.getByTestId('rivalry-compatibility-score')).toHaveTextContent('%');
    expect(screen.getByTestId('rivalry-chaos-score')).toHaveTextContent('%');
    expect(screen.getByTestId('rivalry-mutual-opponents')).toHaveTextContent('MUTUAL VICTIMS');
    expect(screen.getByTestId('rivalry-card-volume-elo')).toHaveTextContent('3,342');
    expect(screen.getByTestId('rivalry-card-midnight-tilt')).toBeInTheDocument();
    expect(screen.getByTestId('rivalry-card-flag-kings')).toBeInTheDocument();
    expect(screen.getByTestId('rivalry-card-opening-clash')).toBeInTheDocument();
    expect(screen.getByTestId('rivalry-card-verdict')).toHaveTextContent(
      'DEMO RIVALRY VERDICT (ILLUSTRATIVE)',
    );
    expect(screen.getByTestId('rivalry-card-verdict')).toHaveTextContent(
      'Hikaru Nakamura vs GothamChess stands at 18–1–2',
    );

    // Swap Corners inverts H2H score cleanly
    fireEvent.click(screen.getByTestId('riv-swap-btn'));
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('2 – 1 – 18');

    // Load Titans demo
    fireEvent.click(screen.getByTestId('rivalry-demo-magnus-hikaru'));
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('14 – 5 – 11');

    cleanup();

    // 2. Test RivalryView directly for cross-platform badge, null midnightWinRate, empty openings, and Fight Poster export concurrency lock
    const p1Cross: ChessWrappedStats = {
      ...structuredClone(SAMPLE_LEGENDS[1].stats),
      isLegend: false,
      dataSource: 'live',
      displayName: 'ChessComOnly',
      chessComHandle: 'ChessComOnly',
      lichessHandle: '',
      midnightGames: 0,
      midnightWinRate: null,
      midnightStatus: 'no_midnight_games',
      midnightStatusLabel: '0 GAMES',
      worstTilt: {
        losses: 0,
        minutes: 0,
        dateStr: 'None',
        eloDrop: 0,
        startTimestamp: 0,
        endTimestamp: 0,
      },
      openings: [],
    };
    const p2Cross: ChessWrappedStats = {
      ...structuredClone(SAMPLE_LEGENDS[3].stats),
      isLegend: false,
      dataSource: 'live',
      displayName: 'LichessOnly',
      chessComHandle: '',
      lichessHandle: 'LichessOnly',
      midnightGames: 0,
      midnightWinRate: null,
      midnightStatus: 'no_midnight_games',
      midnightStatusLabel: '0 GAMES',
      worstTilt: {
        losses: 0,
        minutes: 0,
        dateStr: 'None',
        eloDrop: 0,
        startTimestamp: 0,
        endTimestamp: 0,
      },
      openings: [],
    };
    const crossComparison = computeRivalryComparison({
      year: 2026,
      p1: { stats: p1Cross, opponents: [], source: 'live' },
      p2: { stats: p2Cross, opponents: [], source: 'live' },
    });

    let resolveFonts!: (value: FontFaceSet) => void;
    const pendingFonts = new Promise<FontFaceSet>((resolve) => {
      resolveFonts = resolve;
    });
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: pendingFonts, forEach: vi.fn() },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(createCanvasCtx());
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['poster-png'], { type: 'image/png' }));
    });
    URL.createObjectURL = vi.fn(() => 'blob:rivalry-poster');
    URL.revokeObjectURL = vi.fn();
    const anchorSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const onSelectTheme = vi.fn();
    const onShowToast = vi.fn();

    render(
      createElement(RivalryView, {
        p1ChessCom: 'ChessComOnly',
        p1Lichess: '',
        p2ChessCom: '',
        p2Lichess: 'LichessOnly',
        year: 2026,
        themeId: 'editorial',
        comparison: crossComparison,
        errorMessage: null,
        isLoading: false,
        onP1ChessComChange: vi.fn(),
        onP1LichessChange: vi.fn(),
        onP2ChessComChange: vi.fn(),
        onP2LichessChange: vi.fn(),
        onYearChange: vi.fn(),
        onSelectTheme,
        onSwapPlayers: vi.fn(),
        onSubmit: vi.fn((e) => e.preventDefault()),
        onLoadDemo: vi.fn(),
        onShowToast,
      }),
    );

    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('CROSS-PLATFORM MATCHUP');
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent(
      '0 DIRECT MATCHES IN 2026 — VIRTUAL SHOWDOWN',
    );
    expect(screen.getByTestId('rivalry-card-midnight-tilt')).toHaveTextContent('N/A');
    expect(screen.getByTestId('rivalry-card-midnight-tilt')).toHaveTextContent('0 GAMES');
    expect(screen.getByTestId('rivalry-card-midnight-tilt')).toHaveTextContent('No spirals');
    expect(screen.getByTestId('rivalry-card-midnight-tilt')).not.toHaveTextContent('null%');
    expect(screen.getByTestId('rivalry-card-opening-clash')).toHaveTextContent('Unclassified');

    // Mobile input UX attributes on Rivalry inputs
    for (const id of ['riv-p1-chesscom', 'riv-p1-lichess', 'riv-p2-chesscom', 'riv-p2-lichess']) {
      const input = screen.getByTestId(id) as HTMLInputElement;
      expect(input).toHaveAttribute('autocapitalize', 'none');
      expect(input).toHaveAttribute('autocorrect', 'off');
      expect(input).toHaveAttribute('maxlength', '32');
      expect(input).toHaveAttribute('spellcheck', 'false');
    }

    // Copy Share Link in Rivalry Mode
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    const copyBtn = screen.getByTestId('rivalry-copy-share-link-btn');
    fireEvent.click(copyBtn);
    await waitFor(() => {
      expect(copyBtn).toHaveTextContent('Link Copied');
    });
    expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining('mode=rivalry'));
    expect(onShowToast).toHaveBeenCalledWith('Rivalry share link copied to clipboard', 'lime');

    // Theme pills
    expect(screen.getByTestId('rivalry-theme-btn-editorial')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByTestId('rivalry-theme-btn-midnight'));
    expect(onSelectTheme).toHaveBeenCalledWith('midnight');

    // Export 1:1 with concurrency lock while fonts.ready is pending (only clicked button says Exporting…)
    const btn11 = screen.getByTestId('rivalry-export-1-1-btn');
    const btn916 = screen.getByTestId('rivalry-export-9-16-btn');
    fireEvent.click(btn11);
    expect(btn11).toBeDisabled();
    expect(btn916).toBeDisabled();
    expect(btn11).toHaveTextContent('Exporting…');
    expect(btn916).not.toHaveTextContent('Exporting…');
    fireEvent.click(btn916); // ignored due to lock

    await act(async () => {
      resolveFonts({} as FontFaceSet);
    });

    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith('Exported 1:1 Fight Poster (1080×1080)', 'lime');
    });
    expect(btn11).not.toBeDisabled();
    expect(btn916).not.toBeDisabled();

    // Now export 9:16
    fireEvent.click(btn916);
    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith('Exported 9:16 Fight Poster (1080×1920)', 'lime');
    });
    expect(anchorSpy).toHaveBeenCalledTimes(2);
    expect(THEMES.editorial.name).toBe('Editorial Gambit');

    // Shows "Showing 10 of N" when mutualOpponents > 10
    cleanup();
    const manyMutuals = Array.from({ length: 12 }, (_, idx) => ({
      oppName: `Foe${idx + 1}`,
      oppLower: `foe${idx + 1}`,
      platform: 'chesscom' as const,
      p1Record: {
        oppName: `Foe${idx + 1}`,
        oppLower: `foe${idx + 1}`,
        platform: 'chesscom' as const,
        games: 3,
        wins: 2,
        draws: 0,
        losses: 1,
        scorePct: 67,
        bySpeed: {
          bullet: { w: 0, d: 0, l: 0 },
          blitz: { w: 2, d: 0, l: 1 },
          rapid: { w: 0, d: 0, l: 0 },
          daily: { w: 0, d: 0, l: 0 },
        },
        lastTimestamp: 1,
      },
      p2Record: {
        oppName: `Foe${idx + 1}`,
        oppLower: `foe${idx + 1}`,
        platform: 'chesscom' as const,
        games: 3,
        wins: 2,
        draws: 0,
        losses: 1,
        scorePct: 67,
        bySpeed: {
          bullet: { w: 0, d: 0, l: 0 },
          blitz: { w: 2, d: 0, l: 1 },
          rapid: { w: 0, d: 0, l: 0 },
          daily: { w: 0, d: 0, l: 0 },
        },
        lastTimestamp: 1,
      },
    }));
    render(
      createElement(RivalryView, {
        p1ChessCom: 'ChessComOnly',
        p1Lichess: '',
        p2ChessCom: '',
        p2Lichess: 'LichessOnly',
        year: 2026,
        themeId: 'editorial',
        comparison: { ...crossComparison, mutualOpponents: manyMutuals },
        errorMessage: null,
        isLoading: false,
        onP1ChessComChange: vi.fn(),
        onP1LichessChange: vi.fn(),
        onP2ChessComChange: vi.fn(),
        onP2LichessChange: vi.fn(),
        onYearChange: vi.fn(),
        onSelectTheme: vi.fn(),
        onSwapPlayers: vi.fn(),
        onSubmit: vi.fn((e) => e.preventDefault()),
        onLoadDemo: vi.fn(),
      }),
    );
    expect(screen.getByTestId('mutual-opponents-truncated')).toHaveTextContent('Showing 10 of 12');
  });

  it('validates Corner A & B, caches P1 immediately when P2 fails so retry skips re-fetching P1, and hydrates ?mode=rivalry under StrictMode', async () => {
    const endTs = Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000);
    const p1ProfileCalls: string[] = [];

    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      await new Promise((r) => setTimeout(r, 5));
      if (init?.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/playerone') {
        p1ProfileCalls.push(url);
        return jsonResponse({ username: 'PlayerOne', url: 'https://www.chess.com/member/p1' });
      }
      if (url === 'https://api.chess.com/pub/player/playerone/games/archives') {
        return jsonResponse({
          archives: ['https://api.chess.com/pub/player/playerone/games/2026/05'],
        });
      }
      if (url.endsWith('/playerone/games/2026/05')) {
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/501',
              end_time: endTs,
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: makePlayerPgn('Sicilian Defense'),
              white: { username: 'PlayerOne', rating: 1950, result: 'win' },
              black: { username: 'PlayerTwoLi', rating: 1900, result: 'resigned' },
            },
          ],
        });
      }

      if (url === 'https://api.chess.com/pub/player/badplayer') {
        return jsonResponse({ message: 'Not found' }, 404);
      }

      if (url === 'https://lichess.org/api/user/PlayerTwoLi') {
        return jsonResponse({ id: 'playertwoli', username: 'PlayerTwoLi' });
      }
      if (url.startsWith('https://lichess.org/api/games/user/PlayerTwoLi')) {
        return ndjsonResponse([
          {
            id: 'li-riv-1',
            rated: true,
            variant: 'standard',
            speed: 'blitz',
            createdAt: endTs * 1000 - 120_000,
            lastMoveAt: endTs * 1000,
            status: 'resign',
            winner: 'white',
            players: {
              white: { user: { id: 'playertwoli', name: 'PlayerTwoLi' }, rating: 1910 },
              black: { user: { id: 'otherfoe', name: 'OtherFoe' }, rating: 1880 },
            },
            opening: { eco: 'C50', name: 'Italian Game' },
            moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5',
          },
        ]);
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));
    fireEvent.click(screen.getByTestId('nav-rivalry-btn'));

    // 1. Empty validation
    fireEvent.submit(screen.getByTestId('rivalry-form'));
    const errAlert = screen.getByTestId('rivalry-error');
    expect(errAlert).toHaveAttribute('role', 'alert');
    expect(fetchMock).not.toHaveBeenCalled();

    // 2. P1 succeeds, P2 (BadPlayer) fails 404 -> P1 must already be cached
    fireEvent.change(screen.getByTestId('riv-p1-chesscom'), { target: { value: '@PlayerOne' } });
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: 'BadPlayer' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-error')).toBeInTheDocument();
    });
    expect(p1ProfileCalls).toHaveLength(1);

    // Fix P2 to Lichess handle PlayerTwoLi and resubmit -> P1 hits cache (0 new P1 fetches)
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('riv-p2-lichess'), { target: { value: '@PlayerTwoLi' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();
    });
    expect(p1ProfileCalls).toHaveLength(1);
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('CROSS-PLATFORM MATCHUP');

    // 3. StrictMode URL hydration for ?mode=rivalry
    cleanup();
    localStorage.clear();
    p1ProfileCalls.length = 0;
    window.history.pushState(
      null,
      '',
      '/?mode=rivalry&p1cc=PlayerOne&p2li=PlayerTwoLi&y=2026&theme=felt',
    );

    render(createElement(StrictMode, null, createElement(App)));
    await waitFor(() => {
      expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();
    });
    expect(screen.getByTestId('rivalry-theme-btn-felt')).toHaveAttribute('aria-pressed', 'true');
  });

  it('Regression 1: cancels in-flight legend refresh on Rivalry lookup so legend-refresh-* is never stuck disabled', async () => {
    const endTs = Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000);
    let hikaruAborted = false;

    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/hikaru') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              hikaruAborted = true;
              reject(new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      }
      if (url === 'https://api.chess.com/pub/player/alphauser') {
        return Promise.resolve(
          jsonResponse({ username: 'AlphaUser', url: 'https://www.chess.com/member/a' }),
        );
      }
      if (url === 'https://api.chess.com/pub/player/alphauser/games/archives') {
        return Promise.resolve(
          jsonResponse({
            archives: ['https://api.chess.com/pub/player/alphauser/games/2026/05'],
          }),
        );
      }
      if (url.endsWith('/alphauser/games/2026/05')) {
        return Promise.resolve(
          jsonResponse({
            games: [
              {
                url: 'https://www.chess.com/game/live/701',
                end_time: endTs,
                rated: true,
                time_class: 'blitz',
                rules: 'chess',
                pgn: makePlayerPgn('Italian Game'),
                white: { username: 'AlphaUser', rating: 1800, result: 'win' },
                black: { username: 'BetaUser', rating: 1790, result: 'resigned' },
              },
            ],
          }),
        );
      }
      if (url === 'https://api.chess.com/pub/player/betauser') {
        return Promise.resolve(
          jsonResponse({ username: 'BetaUser', url: 'https://www.chess.com/member/b' }),
        );
      }
      if (url === 'https://api.chess.com/pub/player/betauser/games/archives') {
        return Promise.resolve(
          jsonResponse({
            archives: ['https://api.chess.com/pub/player/betauser/games/2026/05'],
          }),
        );
      }
      if (url.endsWith('/betauser/games/2026/05')) {
        return Promise.resolve(
          jsonResponse({
            games: [
              {
                url: 'https://www.chess.com/game/live/702',
                end_time: endTs,
                rated: true,
                time_class: 'blitz',
                rules: 'chess',
                pgn: makePlayerPgn('Sicilian Defense'),
                white: { username: 'BetaUser', rating: 1790, result: 'win' },
                black: { username: 'AlphaUser', rating: 1800, result: 'resigned' },
              },
            ],
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));

    // Start Hikaru live refresh (stays pending)
    fireEvent.click(screen.getByTestId('legend-refresh-hikaru'));
    expect(screen.getByTestId('legend-refresh-hikaru')).toBeDisabled();

    // Switch to Rivalry and submit while Hikaru refresh is still in flight
    fireEvent.click(screen.getByTestId('nav-rivalry-btn'));
    fireEvent.change(screen.getByTestId('riv-p1-chesscom'), { target: { value: 'AlphaUser' } });
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: 'BetaUser' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();
    });

    // Return Home -> refresh button must be enabled, NOT stuck disabled
    fireEvent.click(screen.getByTestId('nav-home-btn'));
    expect(screen.getByTestId('legend-refresh-hikaru')).not.toBeDisabled();
    expect(screen.getByTestId('legend-refresh-gotham')).not.toBeDisabled();
    expect(hikaruAborted).toBe(true);
  });

  it('Regression 2: concurrent Rivalry submit keeps LoadingOverlay open and Request 2 completes cleanly after Request 1 aborts', async () => {
    const endTs = Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000);
    let resolveReq2P1!: (res: Response) => void;

    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      const url = String(input);
      // Request 1 hangs until aborted
      if (url === 'https://api.chess.com/pub/player/slowone') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        });
      }
      // Request 2 (FastOne vs FastTwo)
      if (url === 'https://api.chess.com/pub/player/fastone') {
        return new Promise<Response>((resolve, reject) => {
          resolveReq2P1 = resolve;
          init?.signal?.addEventListener(
            'abort',
            () => reject(new DOMException('Aborted', 'AbortError')),
            { once: true },
          );
        });
      }
      if (url === 'https://api.chess.com/pub/player/fastone/games/archives') {
        return Promise.resolve(
          jsonResponse({
            archives: ['https://api.chess.com/pub/player/fastone/games/2026/05'],
          }),
        );
      }
      if (url.endsWith('/fastone/games/2026/05')) {
        return Promise.resolve(
          jsonResponse({
            games: [
              {
                url: 'https://www.chess.com/game/live/801',
                end_time: endTs,
                rated: true,
                time_class: 'blitz',
                rules: 'chess',
                pgn: makePlayerPgn('French Defense'),
                white: { username: 'FastOne', rating: 2010, result: 'win' },
                black: { username: 'FastTwo', rating: 1990, result: 'resigned' },
              },
            ],
          }),
        );
      }
      if (url === 'https://api.chess.com/pub/player/fasttwo') {
        return Promise.resolve(
          jsonResponse({ username: 'FastTwo', url: 'https://www.chess.com/member/f2' }),
        );
      }
      if (url === 'https://api.chess.com/pub/player/fasttwo/games/archives') {
        return Promise.resolve(
          jsonResponse({
            archives: ['https://api.chess.com/pub/player/fasttwo/games/2026/05'],
          }),
        );
      }
      if (url.endsWith('/fasttwo/games/2026/05')) {
        return Promise.resolve(
          jsonResponse({
            games: [
              {
                url: 'https://www.chess.com/game/live/802',
                end_time: endTs,
                rated: true,
                time_class: 'blitz',
                rules: 'chess',
                pgn: makePlayerPgn('Caro-Kann Defense'),
                white: { username: 'FastTwo', rating: 1990, result: 'resigned' },
                black: { username: 'FastOne', rating: 2010, result: 'win' },
              },
            ],
          }),
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));
    fireEvent.click(screen.getByTestId('nav-rivalry-btn'));

    // Submit Request 1 (pending on SlowOne)
    fireEvent.change(screen.getByTestId('riv-p1-chesscom'), { target: { value: 'SlowOne' } });
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: 'SlowTwo' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('loading-overlay')).toBeInTheDocument();
    });

    // Submit Request 2 while Request 1 is still pending
    fireEvent.change(screen.getByTestId('riv-p1-chesscom'), { target: { value: 'FastOne' } });
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: 'FastTwo' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    // Wait a tick for Request 1's abort rejection to settle; LoadingOverlay MUST remain open!
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(screen.getByTestId('loading-overlay')).toBeInTheDocument();
    expect(screen.queryByText('Fetch cancelled')).toBeNull();

    // Now resolve Request 2
    resolveReq2P1(jsonResponse({ username: 'FastOne', url: 'https://www.chess.com/member/f1' }));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('loading-overlay')).toBeNull();
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('FastOne');
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('FastTwo');
  });

  it('Regression 3: partial failure after Quick Demo clears stale comparison so Swap Corners does not render stale results', async () => {
    const endTs = Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000);
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/playerone') {
        return jsonResponse({ username: 'PlayerOne', url: 'https://www.chess.com/member/p1' });
      }
      if (url === 'https://api.chess.com/pub/player/playerone/games/archives') {
        return jsonResponse({
          archives: ['https://api.chess.com/pub/player/playerone/games/2026/05'],
        });
      }
      if (url.endsWith('/playerone/games/2026/05')) {
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/901',
              end_time: endTs,
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: makePlayerPgn('Sicilian Defense'),
              white: { username: 'PlayerOne', rating: 1950, result: 'win' },
              black: { username: 'Someone', rating: 1900, result: 'resigned' },
            },
          ],
        });
      }
      if (url === 'https://api.chess.com/pub/player/badplayer') {
        return jsonResponse({ message: 'Not found' }, 404);
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));
    fireEvent.click(screen.getByTestId('nav-rivalry-btn'));

    // Load Quick Demo first so rivComparison & rivP2Data are populated
    fireEvent.click(screen.getByTestId('rivalry-demo-hikaru-gotham'));
    expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();

    // Now submit PlayerOne vs BadPlayer (P1 succeeds, P2 fails 404)
    fireEvent.change(screen.getByTestId('riv-p1-chesscom'), { target: { value: 'PlayerOne' } });
    fireEvent.change(screen.getByTestId('riv-p1-lichess'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: 'BadPlayer' } });
    fireEvent.change(screen.getByTestId('riv-p2-lichess'), { target: { value: '' } });
    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-error')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('rivalry-results')).toBeNull();

    // Swap Corners must NOT resurrect stale demo comparison or compare PlayerOne vs Gotham
    fireEvent.click(screen.getByTestId('riv-swap-btn'));
    expect(screen.queryByTestId('rivalry-results')).toBeNull();
    expect((screen.getByTestId('riv-p1-chesscom') as HTMLInputElement).value).toBe('BadPlayer');
    expect((screen.getByTestId('riv-p2-chesscom') as HTMLInputElement).value).toBe('PlayerOne');
  });

  it('Regression 4: Compare in Rivalry Mode -> Swap Corners -> submit reuses preloaded Hikaru without re-fetching Hikaru', async () => {
    const endTs = Math.floor(Date.UTC(2026, 4, 15, 14, 0, 0) / 1000);
    const fetchedUrls: string[] = [];

    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url === 'https://api.chess.com/pub/player/newopponent') {
        return jsonResponse({ username: 'NewOpponent', url: 'https://www.chess.com/member/no' });
      }
      if (url === 'https://api.chess.com/pub/player/newopponent/games/archives') {
        return jsonResponse({
          archives: ['https://api.chess.com/pub/player/newopponent/games/2026/05'],
        });
      }
      if (url.endsWith('/newopponent/games/2026/05')) {
        return jsonResponse({
          games: [
            {
              url: 'https://www.chess.com/game/live/950',
              end_time: endTs,
              rated: true,
              time_class: 'blitz',
              rules: 'chess',
              pgn: makePlayerPgn("Queen's Gambit"),
              white: { username: 'NewOpponent', rating: 2100, result: 'win' },
              black: { username: 'ClubPlayer', rating: 2050, result: 'resigned' },
            },
          ],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    render(createElement(App));

    // Launch Hikaru Bento directly and click Compare in Rivalry Mode
    fireEvent.click(screen.getByTestId('legend-bento-hikaru'));
    fireEvent.click(screen.getByTestId('compare-rivalry-btn'));

    expect((screen.getByTestId('riv-p1-chesscom') as HTMLInputElement).value).toBe('Hikaru');
    expect((screen.getByTestId('riv-p1-lichess') as HTMLInputElement).value).toBe('GMHikaru');

    // Enter NewOpponent in Corner B, Swap Corners, then Submit
    fireEvent.change(screen.getByTestId('riv-p2-chesscom'), { target: { value: 'NewOpponent' } });
    fireEvent.click(screen.getByTestId('riv-swap-btn'));

    expect((screen.getByTestId('riv-p1-chesscom') as HTMLInputElement).value).toBe('NewOpponent');
    expect((screen.getByTestId('riv-p2-chesscom') as HTMLInputElement).value).toBe('Hikaru');
    expect((screen.getByTestId('riv-p2-lichess') as HTMLInputElement).value).toBe('GMHikaru');

    fireEvent.submit(screen.getByTestId('rivalry-form'));

    await waitFor(() => {
      expect(screen.getByTestId('rivalry-results')).toBeInTheDocument();
    });

    expect(fetchedUrls.some((u) => u.includes('hikaru') || u.includes('GMHikaru'))).toBe(false);
    expect(fetchedUrls.some((u) => u.includes('newopponent'))).toBe(true);
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('NewOpponent');
    expect(screen.getByTestId('rivalry-h2h-banner')).toHaveTextContent('Hikaru Nakamura');
  });

  it('stamps DEMO SNAPSHOT • ILLUSTRATIVE DATA on 1:1 and 9:16 Bento PNGs for demo legends only', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });

    const drawnTexts: string[] = [];
    const ctx = {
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
      fillText: vi.fn((text: string) => {
        drawnTexts.push(text);
      }),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });

    const demoStats = structuredClone(SAMPLE_LEGENDS[0].stats);
    for (const [themeId, ratio] of [
      ['neon', '1:1'],
      ['pop-bento', '1:1'],
      ['neon', '9:16'],
    ] as const) {
      drawnTexts.length = 0;
      await exportBentoPng({
        stats: demoStats,
        themeId,
        ratio,
        copyMode: 'roast',
        spotlight: 'flags_upset',
        shareUrl: 'https://chesswrapped.com/?cc=Hikaru&y=2026',
      });
      expect(drawnTexts).toContain('DEMO SNAPSHOT • ILLUSTRATIVE DATA');
    }

    drawnTexts.length = 0;
    await exportBentoPng({
      stats: { ...demoStats, dataSource: 'live' },
      themeId: 'neon',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com/?cc=Hikaru&y=2026',
    });
    expect(drawnTexts).not.toContain('DEMO SNAPSHOT • ILLUSTRATIVE DATA');
  });
});
