import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { THEMES } from '../src/themes/tokens';
import { CLEAN_ARCHETYPE_TITLES } from '../src/utils/bentoCopy';
import { sfx } from '../src/utils/sfx';
import { resolveTimeZone } from '../src/utils/timezone';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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

function buildPhase3MockFetch() {
  const baseTs = Date.UTC(2026, 4, 15, 14, 0, 0);
  const pgn1 = [
    '[Event "Live Chess"]',
    '[UTCDate "2026.05.15"]',
    '[UTCTime "14:00:00"]',
    '[TimeControl "180+0"]',
    '[Opening "Sicilian Defense: Najdorf"]',
    '',
    '1. e4 {[%clk 0:02:58.0]} 1... c5 {[%clk 0:02:58.0]} 2. Nf3 {[%clk 0:02:55.0]} 2... d6 {[%clk 0:02:54.0]} 3. d4 {[%clk 0:02:51.0]} 3... cxd4 {[%clk 0:02:50.0]} 4. Nxd4 {[%clk 0:02:48.0]} 4... Nf6 {[%clk 0:02:46.0]} 5. Nc3 {[%clk 0:02:44.0]} 5... a6 {[%clk 0:02:42.0]} 6. Be3 {[%clk 0:02:40.0]} 6... e5 {[%clk 0:02:38.0]} 1-0',
  ].join('\n');

  const pgn2 = [
    '[Event "Live Chess"]',
    '[UTCDate "2026.05.16"]',
    '[UTCTime "15:00:00"]',
    '[TimeControl "180+0"]',
    '[Opening "Italian Game"]',
    '',
    '1. e4 {[%clk 0:02:58.0]} 1... e5 {[%clk 0:02:58.0]} 2. Nf3 {[%clk 0:02:55.0]} 2... Nc6 {[%clk 0:02:54.0]} 3. Bc4 {[%clk 0:02:51.0]} 3... Bc5 {[%clk 0:02:50.0]} 4. O-O {[%clk 0:02:47.0]} 4... Nf6 {[%clk 0:02:45.0]} 1-0',
  ].join('\n');

  return vi.fn<typeof fetch>(async (input) => {
    const url = String(input);
    if (url === 'https://api.chess.com/pub/player/phase3ace') {
      return jsonResponse({
        username: 'Phase3Ace',
        name: 'Phase3 Ace',
        url: 'https://www.chess.com/member/phase3ace',
      });
    }
    if (url === 'https://api.chess.com/pub/player/phase3ace/games/archives') {
      return jsonResponse({
        archives: ['https://api.chess.com/pub/player/phase3ace/games/2026/05'],
      });
    }
    if (url.endsWith('/2026/05')) {
      return jsonResponse({
        games: [
          {
            url: 'https://www.chess.com/game/live/301',
            end_time: Math.floor(baseTs / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: pgn1,
            white: { username: 'Phase3Ace', rating: 1850, result: 'win' },
            black: { username: 'RivalOne', rating: 2050, result: 'resigned' },
          },
          {
            url: 'https://www.chess.com/game/live/302',
            end_time: Math.floor((baseTs + 86_400_000) / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: pgn2,
            white: { username: 'Phase3Ace', rating: 1865, result: 'resigned' },
            black: { username: 'RivalOne', rating: 1840, result: 'win' },
          },
          {
            url: 'https://www.chess.com/game/live/303',
            end_time: Math.floor((baseTs + 172_800_000) / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: pgn2,
            white: { username: 'RivalOne', rating: 1900, result: 'win' },
            black: { username: 'Phase3Ace', rating: 1858, result: 'resigned' },
          },
          {
            url: 'https://www.chess.com/game/live/304',
            end_time: Math.floor((baseTs + 259_200_000) / 1000),
            rated: true,
            time_class: 'blitz',
            rules: 'chess',
            pgn: pgn2,
            white: { username: 'RivalOne', rating: 1905, result: 'win' },
            black: { username: 'Phase3Ace', rating: 1850, result: 'timeout' },
          },
        ],
      });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  });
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

describe('Phase 3 Black-Box Acceptance Suite', () => {
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    localStorage.clear();
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
    vi.stubGlobal('scrollTo', vi.fn());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    }
    if (originalClipboard) {
      Object.defineProperty(navigator, 'clipboard', originalClipboard);
    } else {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('runs full E2E Landing -> Story -> Bento Studio flow with theme/ratio/copy/spotlight controls, PNG exports, share link, Rivalry toast, and workspace cleanliness', async () => {
    const _tz = resolveTimeZone();
    expect(_tz.length).toBeGreaterThan(0);

    vi.stubGlobal('fetch', buildPhase3MockFetch());
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      createAcceptanceCanvasCtx(),
    );
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['acceptance-png'], { type: 'image/png' }));
    });
    const createObjectUrlMock = vi.fn(() => 'blob:acceptance-png');
    URL.createObjectURL = createObjectUrlMock;
    URL.revokeObjectURL = vi.fn();
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const clipboardWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWrite },
    });

    render(createElement(App));

    // 1. Landing -> submit lookup
    fireEvent.change(screen.getByTestId('input-chesscom'), { target: { value: 'Phase3Ace' } });
    fireEvent.submit(screen.getByTestId('solo-lookup-form'));

    // 2. StoryFlow -> progress to Slide 7 and unveil Bento Studio
    await waitFor(() => {
      expect(screen.getByTestId('slide-1')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('story-progress-6'));
    expect(screen.getByTestId('slide-7')).toBeInTheDocument();
    const roastArchetypeName = screen.getByTestId('archetype-name').textContent?.trim() ?? '';
    expect(roastArchetypeName.length).toBeGreaterThan(0);

    fireEvent.click(screen.getByTestId('unveil-bento-btn'));
    expect(
      await screen.findByTestId('bento-preview', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();

    // 3. Switch themes on Bento Studio
    for (const themeId of ['editorial', 'midnight', 'felt', 'neon'] as const) {
      fireEvent.click(screen.getByTestId(`bento-theme-btn-${themeId}`));
      expect(screen.getByTestId('bento-preview')).toHaveAttribute('data-theme', themeId);
      expect(screen.getByTestId('bento-summary-card')).toHaveStyle({
        backgroundColor: THEMES[themeId].bg,
      });
    }

    // 4. Toggle 9:16 Story Frame -> verify header + scannable QR SVG
    fireEvent.click(screen.getByTestId('bento-ratio-btn-9-16'));
    expect(screen.getByTestId('bento-story-frame')).toBeInTheDocument();
    const qrSvg = screen.getByTestId('bento-story-qr');
    expect(qrSvg).toHaveAttribute('role', 'img');
    expect(qrSvg.getAttribute('data-qr-url')).toContain('cc=Phase3Ace');

    // 5. Switch Roast -> Clean mode
    fireEvent.click(screen.getByTestId('bento-copy-mode-clean'));
    expect(screen.getByTestId('bento-editorial-banner')).toHaveTextContent('PLAYER PROFILE');
    const cleanTitles = Object.values(CLEAN_ARCHETYPE_TITLES);
    const bannerTitle = screen.getByTestId('bento-banner-archetype').textContent?.trim() ?? '';
    expect(cleanTitles).toContain(bannerTitle);

    // 6. Switch Spotlight metrics
    fireEvent.click(screen.getByTestId('bento-spotlight-btn-nemesis'));
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('TOUGHEST FOE');
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('@RivalOne');

    fireEvent.click(screen.getByTestId('bento-spotlight-btn-color_split'));
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('W / B WIN %');

    // 7. Export 1:1 and 9:16 PNGs
    fireEvent.click(screen.getByTestId('download-png-1-1-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('app-toast')).toHaveTextContent('Exported 1:1 PNG (1080×1080)');
    });

    fireEvent.click(screen.getByTestId('download-png-9-16-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('app-toast')).toHaveTextContent(
        'Exported 9:16 Story PNG (1080×1920)',
      );
    });
    expect(createObjectUrlMock).toHaveBeenCalledTimes(2);
    expect(anchorClickSpy).toHaveBeenCalledTimes(2);

    // 8. Copy Share Link
    fireEvent.click(screen.getByTestId('copy-share-link-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('app-toast')).toHaveTextContent('Share link copied to clipboard');
    });
    expect(clipboardWrite).toHaveBeenCalledWith(expect.stringContaining('cc=Phase3Ace'));

    // 9. Trigger Compare in Rivalry Mode navigation & Corner A pre-fill
    fireEvent.click(screen.getByTestId('compare-rivalry-btn'));
    expect(
      await screen.findByTestId('rivalry-view', undefined, { timeout: 5000 }),
    ).toBeInTheDocument();
    expect((screen.getByTestId('riv-p1-chesscom') as HTMLInputElement).value).toBe('Phase3Ace');

    // 10. Verify Legend selection keeps ?cc/?li out of URL bar while QR uses Legend handles
    fireEvent.click(screen.getByTestId('nav-home-btn'));
    fireEvent.click(screen.getByTestId('legend-card-hikaru'));
    fireEvent.click(await screen.findByTestId('skip-to-card-btn', undefined, { timeout: 5000 }));
    fireEvent.click(
      await screen.findByTestId('bento-ratio-btn-9-16', undefined, { timeout: 5000 }),
    );
    expect(window.location.search).not.toContain('cc=');
    expect(window.location.search).not.toContain('li=');
    expect(screen.getByTestId('bento-story-qr').getAttribute('data-qr-url')).toContain(
      'legend=hikaru',
    );

    // 11. Workspace cleanliness: TODO.md must NOT exist in d:\PROJECTS\chess_wrapped
    expect(workspaceFileExists('TODO.md')).toBe(false);
  }, 15_000);
});
