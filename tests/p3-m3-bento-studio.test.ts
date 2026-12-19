import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BentoCard } from '../src/components/BentoCard';
import { BentoPreview } from '../src/components/BentoPreview';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends';
import { getRelativeLuminance } from '../src/themes/contrast';
import { THEME_ORDER, THEMES } from '../src/themes/tokens';
import type { ChessWrappedStats, ThemeId } from '../src/types';
import { sfx } from '../src/utils/sfx';

function makeStats(overrides: Partial<ChessWrappedStats> = {}): ChessWrappedStats {
  return {
    ...structuredClone(SAMPLE_LEGENDS[0].stats),
    ...overrides,
  };
}

function createSimpleCanvasCtx(): CanvasRenderingContext2D {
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

describe('P3-M3: <BentoCard /> 8 Blueprint Slots & Edge Cases', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders all 8 blueprint slots, 53x7 (371) column-major heatmap cells, 12-month bars, Opening DNA, and editorial contrast/overhang safety', () => {
    const stats = makeStats({
      year: 2026,
      displayName: 'Hikaru',
      chessComHandle: 'Hikaru',
      lichessHandle: 'GMHikaru',
      monogram: 'HK',
      avatarUrl: undefined,
      totalGames: 10420,
      chessComGames: 8940,
      lichessGames: 1480,
      winRate: 64,
      eloDelta: 48,
      peakRating: 3340,
      peakFormat: 'Blitz',
      peakPlatform: 'chesscom',
      totalMoves: 385500,
      avgMoves: 37,
      pawnKm: 19.3,
      hoursPlayed: 612,
      timeZone: 'America/New_York',
      archetype: {
        id: 'bullet_addict',
        name: 'The 2 AM Bullet Addict',
        roast: 'Sleep is temporary; rating is forever.',
      },
    });

    render(
      createElement(BentoCard, {
        stats,
        themeId: 'editorial',
        copyMode: 'roast',
        spotlight: 'flags_upset',
      }),
    );

    const card = screen.getByTestId('bento-summary-card');
    expect(card).toHaveStyle({ backgroundColor: THEMES.editorial.bg });

    // Slot 1: Header (monogram, MY 2026, handles, peak badge)
    expect(card).toHaveTextContent('HK');
    expect(card).toHaveTextContent('MY 2026');
    expect(card).toHaveTextContent('@Hikaru • @GMHikaru');
    expect(card).toHaveTextContent('PEAK 3,340 BLITZ');

    // Slot 2: Top-Left (Games Played, platform split, 12 monthly bars)
    expect(card).toHaveTextContent('GAMES PLAYED');
    expect(card).toHaveTextContent('10,420');
    expect(card).toHaveTextContent('8,940 Chess.com • 1,480 Lichess');
    for (let i = 0; i < 12; i++) {
      expect(screen.getByTestId(`bento-month-bar-${i}`)).toBeInTheDocument();
    }

    // Slot 3: Top-Right (Win / Tilt Rate, ELO delta pill, worst tilt footer)
    expect(card).toHaveTextContent('WIN / TILT RATE');
    expect(card).toHaveTextContent('64%');
    expect(card).toHaveTextContent('+48 ELO');

    // Slot 4: Middle Row 3x (Peak ELO, Total Moves, Spotlight)
    expect(card).toHaveTextContent('PEAK ELO');
    expect(card).toHaveTextContent('3,340');
    expect(card).toHaveTextContent('TOTAL MOVES');
    expect(card).toHaveTextContent('385.5K');
    expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent('FLAGS / UPSET');

    // Slot 5: Opening DNA stacked bar + legend
    expect(screen.getByTestId('bento-opening-dna-bar')).toBeInTheDocument();
    expect(screen.getByTestId('bento-dna-segment-0')).toBeInTheDocument();

    // Slot 6: Editorial Banner contrast fix & zero right-edge clipping classes
    const banner = screen.getByTestId('bento-editorial-banner');
    expect(banner).toHaveClass('overflow-visible');
    const bannerLabel = screen.getByText('CHESS CLASS');
    expect(bannerLabel).toHaveStyle({ color: '#D4CFC4' });
    const archetypeSpan = screen.getByTestId('bento-banner-archetype');
    expect(archetypeSpan).toHaveClass('font-serif', 'italic', 'pr-2');
    expect(archetypeSpan).toHaveTextContent('The 2 AM Bullet Addict');

    // Slot 7: 53x7 (371 cells) column-major heatmap with null out-of-year slots
    const grid = screen.getByTestId('bento-heatmap-grid');
    expect(grid).toHaveStyle({ gridAutoFlow: 'column' });
    const heatCells = screen.getAllByTestId('bento-heat-cell');
    expect(heatCells).toHaveLength(371);
    const nullCells = heatCells.filter((el) => el.getAttribute('data-heat-state') === 'null');
    expect(nullCells.length).toBeGreaterThan(0);

    // Slot 8: Footer
    expect(card).toHaveTextContent('CHESSWRAPPED.COM // 2026');
    expect(card).toHaveTextContent('America/New_York');
  });

  it('handles avatarUrl error fallback to monogram, empty openings fallback, and empty heatmap guard', () => {
    const stats = makeStats({
      avatarUrl: 'https://broken.example.com/avatar.png',
      monogram: 'MC',
      openings: [],
      heatmapColumns: 0,
      heatmapMatrix: [],
    });

    render(
      createElement(BentoCard, {
        stats,
        themeId: 'neon',
        copyMode: 'clean',
        spotlight: 'nemesis',
      }),
    );

    const img = screen.getByAltText(stats.displayName);
    expect(img).toHaveAttribute('src', 'https://broken.example.com/avatar.png');
    fireEvent.error(img);
    expect(screen.queryByAltText(stats.displayName)).toBeNull();
    expect(screen.getByText('MC')).toBeInTheDocument();

    expect(screen.getByText('No classified openings')).toBeInTheDocument();
    expect(screen.getByText('No matrix data')).toBeInTheDocument();
    expect(screen.queryByTestId('bento-heatmap-grid')).toBeNull();
  });
});

describe('P3-M3: <BentoPreview /> Interactive Studio Controls & Actions', () => {
  const originalShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share');
  const originalCanShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'canShare');
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    sfx.setEnabled(false);
    sfx.dispose();
    window.history.pushState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (originalShareDescriptor) {
      Object.defineProperty(navigator, 'share', originalShareDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>).share;
    }
    if (originalCanShareDescriptor) {
      Object.defineProperty(navigator, 'canShare', originalCanShareDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>).canShare;
    }
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    }
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('switches 4 themes, 1:1 vs 9:16 Story Frame with dark-on-light QrCodeSvg, Roast/Clean modes, and all 4 Spotlight tiles', () => {
    const stats = makeStats();
    const onReplayStory = vi.fn();
    const onBackHome = vi.fn();

    function ControlledStudio() {
      const [themeId, setThemeId] = useState<ThemeId>('neon');
      return createElement(BentoPreview, {
        stats,
        themeId,
        activeHandles: { cc: 'Hikaru', li: '' },
        onSelectTheme: setThemeId,
        onReplayStory,
        onBackHome,
      });
    }

    render(createElement(ControlledStudio));

    // Initially 1:1 mode -> no story frame or QR
    expect(screen.queryByTestId('bento-story-frame')).toBeNull();
    expect(screen.queryByTestId('bento-story-qr')).toBeNull();

    // Toggle to 9:16 Story Frame
    fireEvent.click(screen.getByTestId('bento-ratio-btn-9-16'));
    expect(screen.getByTestId('bento-ratio-btn-9-16')).toHaveAttribute('aria-pressed', 'true');
    const storyFrame = screen.getByTestId('bento-story-frame');
    expect(storyFrame).toHaveTextContent(`MY ${stats.year} IN 64 SQUARES`);
    expect(storyFrame).toHaveTextContent(stats.archetype.name);

    // Check dark-on-light QR SVG polarity across all 4 themes
    for (const id of THEME_ORDER) {
      fireEvent.click(screen.getByTestId(`bento-theme-btn-${id}`));
      expect(screen.getByTestId('bento-preview')).toHaveAttribute('data-theme', id);
      expect(screen.getByTestId('bento-summary-card')).toHaveStyle({
        backgroundColor: THEMES[id].bg,
      });

      const qrSvg = screen.getByTestId('bento-story-qr');
      const rectFill = qrSvg.querySelector('rect')?.getAttribute('fill') ?? '';
      const pathFill = qrSvg.querySelector('path')?.getAttribute('fill') ?? '';
      expect(getRelativeLuminance(rectFill), `${id} QR bg lighter`).toBeGreaterThan(
        getRelativeLuminance(pathFill),
      );
      expect(qrSvg.getAttribute('data-qr-url')).toContain(`theme=${id}`);
    }

    // Switch back to 1:1 -> Story Frame disappears
    fireEvent.click(screen.getByTestId('bento-ratio-btn-1-1'));
    expect(screen.queryByTestId('bento-story-frame')).toBeNull();

    // Roast vs Clean Mode toggle
    expect(screen.getByTestId('bento-editorial-banner')).toHaveTextContent('CHESS CLASS');
    fireEvent.click(screen.getByTestId('bento-copy-mode-clean'));
    expect(screen.getByTestId('bento-copy-mode-clean')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('bento-editorial-banner')).toHaveTextContent('PLAYER PROFILE');
    expect(screen.getByTestId('bento-summary-card')).toHaveTextContent('WIN RATE');

    fireEvent.click(screen.getByTestId('bento-copy-mode-roast'));
    expect(screen.getByTestId('bento-editorial-banner')).toHaveTextContent('CHESS CLASS');

    // All 4 Spotlight buttons update spotlight tile
    const spotlightAssertions = [
      { id: 'nemesis', expected: `${stats.year} NEMESIS` },
      { id: 'color_split', expected: 'W / B WIN %' },
      { id: 'en_passant_clock', expected: 'EN PASSANT' },
      { id: 'flags_upset', expected: 'FLAGS / UPSET' },
    ] as const;

    for (const item of spotlightAssertions) {
      fireEvent.click(screen.getByTestId(`bento-spotlight-btn-${item.id}`));
      expect(screen.getByTestId(`bento-spotlight-btn-${item.id}`)).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      expect(screen.getByTestId('bento-spotlight-tile')).toHaveTextContent(item.expected);
    }

    // Replay & Back Home callbacks
    fireEvent.click(screen.getByTestId('replay-story-btn'));
    expect(onReplayStory).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('back-home-btn'));
    expect(onBackHome).toHaveBeenCalledTimes(1);
  });

  it('exports 1:1 and 9:16 PNGs, recovers from export errors, copies share link, handles conditional Web Share, and triggers Phase 4 Rivalry hook', async () => {
    delete (navigator as unknown as Record<string, unknown>).share;
    const stats = makeStats();
    const onShowToast = vi.fn();

    const { rerender } = render(
      createElement(BentoPreview, {
        stats,
        themeId: 'neon',
        activeHandles: { cc: 'Hikaru', li: '' },
        onSelectTheme: vi.fn(),
        onReplayStory: vi.fn(),
        onBackHome: vi.fn(),
        onShowToast,
      }),
    );

    // Web Share button is omitted when navigator.share is absent
    expect(screen.queryByTestId('web-share-btn')).toBeNull();

    // Compare in Rivalry Mode without onCompareRivalry uses accessible inline status
    fireEvent.click(screen.getByTestId('compare-rivalry-btn'));
    expect(screen.getByTestId('bento-inline-status')).toHaveTextContent(
      'Rivalry comparison ready — open 2P Rivalry mode to compare',
    );

    // Mock Canvas + fonts + URL object creation for PNG export
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(createSimpleCanvasCtx());
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });
    URL.createObjectURL = vi.fn(() => 'blob:mock-png');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    fireEvent.click(screen.getByTestId('download-png-1-1-btn'));
    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith('Exported 1:1 PNG (1080×1080)', 'lime');
    });

    fireEvent.click(screen.getByTestId('download-png-9-16-btn'));
    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith('Exported 9:16 Story PNG (1080×1920)', 'lime');
    });

    // Error recovery: getContext returns null -> red toast + isExporting resets so buttons re-enable
    getContextSpy.mockReturnValueOnce(null);
    fireEvent.click(screen.getByTestId('download-png-1-1-btn'));
    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith(
        'Could not initialize 2D canvas context for PNG export.',
        'red',
      );
    });
    expect(screen.getByTestId('download-png-1-1-btn')).not.toBeDisabled();

    // Copy Share Link
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    fireEvent.click(screen.getByTestId('copy-share-link-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('copy-share-link-btn')).toHaveTextContent('✓ Link Copied');
    });
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('?cc=Hikaru&li=GMHikaru&y=2026&theme=neon'),
    );
    expect(onShowToast).toHaveBeenCalledWith('Share link copied to clipboard', 'lime');

    // Re-render with navigator.share present -> web-share-btn visible & functional
    const shareMock = vi.fn().mockResolvedValue(undefined);
    const canShareMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'share', { configurable: true, value: shareMock });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShareMock });
    const onCompareRivalry = vi.fn();

    rerender(
      createElement(BentoPreview, {
        stats,
        themeId: 'neon',
        activeHandles: { cc: 'Hikaru', li: '' },
        onSelectTheme: vi.fn(),
        onReplayStory: vi.fn(),
        onBackHome: vi.fn(),
        onShowToast,
        onCompareRivalry,
      }),
    );

    const shareBtn = screen.getByTestId('web-share-btn');
    expect(shareBtn).toBeInTheDocument();
    fireEvent.click(shareBtn);
    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith('Shared Chess Wrapped card!', 'lime');
    });
    expect(shareMock).toHaveBeenCalledTimes(1);

    // Compare in Rivalry Mode invokes callback when provided
    fireEvent.click(screen.getByTestId('compare-rivalry-btn'));
    expect(onCompareRivalry).toHaveBeenCalledWith(stats);
  });
});
