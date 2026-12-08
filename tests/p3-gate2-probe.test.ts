import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BentoCard } from '../src/components/BentoCard';
import { BentoPreview } from '../src/components/BentoPreview';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends';
import { exportBentoPng, generateExportFilename } from '../src/export/bentoCanvasExporter';
import { computeItalicSerifSafeBounds } from '../src/export/canvasGeometry';
import { getContrastRatio, getRelativeLuminance } from '../src/themes/contrast';
import { THEME_ORDER, THEMES } from '../src/themes/tokens';
import type { ChessWrappedStats } from '../src/types';
import { getBannerLabelColor } from '../src/utils/bentoCopy';
import { generateQrMatrix, getQrThemeColors } from '../src/utils/qrCode';
import { sfx } from '../src/utils/sfx';
import { buildShareableWrappedUrl } from '../src/utils/urlParams';

function makeStats(overrides: Partial<ChessWrappedStats> = {}): ChessWrappedStats {
  return {
    ...structuredClone(SAMPLE_LEGENDS[0].stats),
    ...overrides,
  };
}

function makeZeroGameStats(overrides: Partial<ChessWrappedStats> = {}): ChessWrappedStats {
  return makeStats({
    isLegend: false,
    year: 2026,
    displayName: 'ZeroPlayer',
    chessComHandle: 'ZeroPlayer',
    lichessHandle: '',
    avatarUrl: undefined,
    monogram: 'ZP',
    totalGames: 0,
    chessComGames: 0,
    lichessGames: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    winRate: 0,
    peakRating: 0,
    eloDelta: 0,
    totalMoves: 0,
    avgMoves: 0,
    pawnKm: 0,
    timeSplit: { bullet: 0, blitz: 0, rapid: 0, daily: 0 },
    hoursPlayed: 0,
    monthlyCounts: new Array(12).fill(0),
    heatmapStartDow: 4,
    heatmapColumns: 0,
    heatmapDays: [],
    heatmapMatrix: [],
    openings: [],
    mostLethal: null,
    cursedHabit: null,
    whiteStats: { games: 0, wins: 0, draws: 0, losses: 0, winRate: 0, bestOpening: null },
    blackStats: { games: 0, wins: 0, draws: 0, losses: 0, winRate: 0, bestOpening: null },
    giantKiller: null,
    fastestCollapse: null,
    bestHeater: null,
    worstTilt: {
      losses: 0,
      minutes: 0,
      dateStr: '',
      eloDrop: 0,
      startTimestamp: 0,
      endTimestamp: 0,
    },
    flagWins: 0,
    flagPct: 0,
    closestFlagEscape: null,
    biggestTimeBankRegret: null,
    nemesis: null,
    favoriteVictim: null,
    viralCounters: {
      enPassantCount: 0,
      castling: { kingside: 0, queenside: 0, uncastled: 0, castledRate: 0 },
      underpromotions: { total: 0, knight: 0, bishop: 0, rook: 0 },
    },
    ...overrides,
  });
}

interface RecordedTextDraw {
  text: string;
  x: number;
  y: number;
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  textAlign: CanvasTextAlign;
}

interface RecordedRectDraw {
  x: number;
  y: number;
  w: number;
  h: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
}

function createProbeCanvasContext(eventLog?: string[]) {
  const fillTexts: RecordedTextDraw[] = [];
  const fillRects: RecordedRectDraw[] = [];
  let currentFont = '500 16px "Space Grotesk", sans-serif';
  let currentFillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let currentStrokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let currentTextAlign: CanvasTextAlign = 'left';

  const extractPx = (font: string): number => {
    const match = /(\d+(?:\.\d+)?)px/.exec(font);
    return match ? Number(match[1]) : 16;
  };

  const ctx = {
    get font() {
      return currentFont;
    },
    set font(v: string) {
      currentFont = v;
    },
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(v: string | CanvasGradient | CanvasPattern) {
      currentFillStyle = v;
    },
    get strokeStyle() {
      return currentStrokeStyle;
    },
    set strokeStyle(v: string | CanvasGradient | CanvasPattern) {
      currentStrokeStyle = v;
    },
    get textAlign() {
      return currentTextAlign;
    },
    set textAlign(v: CanvasTextAlign) {
      currentTextAlign = v;
    },
    lineWidth: 1,
    globalAlpha: 1,
    textBaseline: 'top' as CanvasTextBaseline,
    measureText: vi.fn((text: string) => {
      const px = extractPx(currentFont);
      const width = text.length * px * 0.56;
      const isItalic = currentFont.toLowerCase().includes('italic');
      return {
        width,
        actualBoundingBoxRight:
          currentTextAlign === 'center'
            ? width / 2 + (isItalic ? px * 0.14 : 0)
            : width + (isItalic ? px * 0.14 : 0),
      } as TextMetrics;
    }),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      eventLog?.push('fillRect');
      fillRects.push({ x, y, w, h, fillStyle: currentFillStyle });
    }),
    strokeRect: vi.fn(() => {
      eventLog?.push('strokeRect');
    }),
    fillText: vi.fn((text: string, x: number, y: number) => {
      eventLog?.push('fillText');
      fillTexts.push({
        text,
        x,
        y,
        font: currentFont,
        fillStyle: currentFillStyle,
        textAlign: currentTextAlign,
      });
    }),
    drawImage: vi.fn(),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    fillTexts,
    fillRects,
  };
}

describe('Gate 2 Probe 1: Extreme Bento & Export Boundary Inputs', () => {
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    }
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
  });

  it('renders <BentoCard /> and exports 1:1 / 9:16 PNG cleanly for zero-game, unrated, negative ELO delta, and all-null heatmap accounts', async () => {
    const zeroStats = makeZeroGameStats({
      eloDelta: -312,
      peakRating: 0,
      heatmapColumns: 53,
      heatmapMatrix: new Array<number | null>(371).fill(null),
    });

    const { rerender } = render(
      createElement(BentoCard, {
        stats: zeroStats,
        themeId: 'neon',
        copyMode: 'roast',
        spotlight: 'nemesis',
      }),
    );

    const card = screen.getByTestId('bento-summary-card');
    expect(card).toHaveTextContent('0 Games');
    expect(card).toHaveTextContent('UNRATED');
    expect(card).toHaveTextContent('0 ELO');
    expect(card).toHaveTextContent('No classified openings');
    expect(screen.getAllByTestId('bento-heat-cell')).toHaveLength(371);
    expect(
      screen
        .getAllByTestId('bento-heat-cell')
        .every((el) => el.getAttribute('data-heat-state') === 'null'),
    ).toBe(true);

    // Negative ELO delta renders when rated (peakRating > 0)
    const ratedNegativeDelta = makeZeroGameStats({
      peakRating: 1450,
      eloDelta: -312,
      heatmapColumns: 0,
      heatmapMatrix: [],
    });
    rerender(
      createElement(BentoCard, {
        stats: ratedNegativeDelta,
        themeId: 'felt',
        copyMode: 'clean',
        spotlight: 'en_passant_clock',
      }),
    );
    expect(screen.getByTestId('bento-summary-card')).toHaveTextContent('-312 ELO');
    expect(screen.getByText('No matrix data')).toBeInTheDocument();

    // Leap-year 366-day heatmap (54 columns when starting Saturday)
    const leapMatrix = [
      ...new Array<null>(6).fill(null),
      ...new Array<number>(366).fill(2),
      ...new Array<null>(6).fill(null),
    ];
    const leapStats = makeZeroGameStats({
      peakRating: 1800,
      eloDelta: -45,
      heatmapStartDow: 6,
      heatmapColumns: 54,
      heatmapDays: new Array<number>(366).fill(2),
      heatmapMatrix: leapMatrix,
    });
    rerender(
      createElement(BentoCard, {
        stats: leapStats,
        themeId: 'midnight',
        copyMode: 'roast',
        spotlight: 'color_split',
      }),
    );
    expect(screen.getAllByTestId('bento-heat-cell')).toHaveLength(54 * 7);

    // Verify exportBentoPng does not crash or produce NaN coordinates on zero/empty/leap stats
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    const probeCtx = createProbeCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(probeCtx.ctx);
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['ok'], { type: 'image/png' }));
    });

    const zeroExport = await exportBentoPng({
      stats: zeroStats,
      themeId: 'neon',
      ratio: '9:16',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });
    expect(zeroExport.width).toBe(1080);
    expect(zeroExport.height).toBe(1920);
    for (const r of probeCtx.fillRects) {
      expect(Number.isFinite(r.x)).toBe(true);
      expect(Number.isFinite(r.y)).toBe(true);
      expect(Number.isFinite(r.w)).toBe(true);
      expect(Number.isFinite(r.h)).toBe(true);
    }
  });

  it('clamps ultra-long handles, timezones, nemesis @oppName, and 60+ char italic serif titles without right-edge overflow', async () => {
    const long65 = 'UltraLongGrandmasterHandle_ABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789X';
    const longStats = makeStats({
      displayName: `GM ${long65}`,
      chessComHandle: long65,
      lichessHandle: `LI_${long65}`,
      timeZone: 'America/Argentina/ComodRivadavia_Extremely_Long_TimeZone_Name_2026',
      nemesis: {
        oppName: `Nemesis_${long65}`,
        oppLower: `nemesis_${long65.toLowerCase()}`,
        platform: 'chesscom',
        games: 40,
        wins: 10,
        draws: 5,
        losses: 25,
        scorePct: 31,
        bySpeed: {
          bullet: { w: 10, d: 5, l: 25 },
          blitz: { w: 0, d: 0, l: 0 },
          rapid: { w: 0, d: 0, l: 0 },
          daily: { w: 0, d: 0, l: 0 },
        },
        lastTimestamp: 1,
      },
      archetype: {
        id: 'bullet_addict',
        name: 'The Unstoppable Midnight Hyperbullet Premoving Chaos Grandmaster Virtuoso',
        roast:
          'You played sixty-four thousand premoved bullet games at three in the morning without once looking at your opponent threats or remaining clock.',
      },
    });

    // Direct italic-serif bounds check for 60+ char string (right-aligned 1:1 & centered 9:16)
    const bounds1x1 = computeItalicSerifSafeBounds({
      boxX: 36,
      boxWidth: 1008,
      leftReservedWidth: 180,
      startFontSize: 42,
      minFontSize: 24,
      innerPad: 20,
      text: longStats.archetype.name,
      measureText: (fontSize, candidate) => {
        const width = candidate.length * fontSize * 0.56;
        return { width, actualBoundingBoxRight: width + fontSize * 0.14 };
      },
    });
    expect(bounds1x1.fontSize).toBe(24);
    expect(bounds1x1.text.endsWith('…')).toBe(true);
    expect(bounds1x1.drawnRight).toBeLessThanOrEqual(36 + 1008 - 12);
    expect(bounds1x1.drawnLeft).toBeGreaterThanOrEqual(36 + 20 + 180);

    const bounds9x16Centered = computeItalicSerifSafeBounds({
      boxX: 40,
      boxWidth: 1000,
      leftReservedWidth: 0,
      startFontSize: 80,
      minFontSize: 48,
      innerPad: 32,
      align: 'center',
      text: longStats.archetype.name,
      measureText: (fontSize, candidate) => {
        const width = candidate.length * fontSize * 0.56;
        return { width, actualBoundingBoxRight: width + fontSize * 0.2 };
      },
    });
    expect(bounds9x16Centered.fontSize).toBe(48);
    expect(bounds9x16Centered.text.endsWith('…')).toBe(true);
    expect(bounds9x16Centered.drawnRight).toBeLessThanOrEqual(40 + 1000 - 12);
    expect(bounds9x16Centered.drawnLeft).toBeGreaterThanOrEqual(40 + 32);

    // Opening DNA all-0% DOM & Canvas parity
    const zeroPctOpeningsStats = makeStats({
      openings: [
        { name: 'Sicilian Defense', games: 1, wins: 1, draws: 0, losses: 0, pct: 0, winRate: 100 },
        { name: 'French Defense', games: 1, wins: 0, draws: 0, losses: 1, pct: 0, winRate: 0 },
      ],
    });
    render(
      createElement(BentoCard, {
        stats: zeroPctOpeningsStats,
        themeId: 'neon',
        copyMode: 'roast',
        spotlight: 'flags_upset',
      }),
    );
    expect(screen.getByTestId('bento-dna-segment-0')).toHaveStyle({ width: '50%' });
    expect(screen.getByTestId('bento-dna-segment-1')).toHaveStyle({ width: '50%' });
    cleanup();

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    const probeCtx = createProbeCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(probeCtx.ctx);
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['ok'], { type: 'image/png' }));
    });

    await exportBentoPng({
      stats: zeroPctOpeningsStats,
      themeId: 'neon',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });

    const dnaRects = probeCtx.fillRects.filter(
      (r) =>
        (r.fillStyle === THEMES.neon.dnaColors[0] || r.fillStyle === THEMES.neon.dnaColors[1]) &&
        Math.abs(r.h - 22) < 0.01,
    );
    expect(dnaRects).toHaveLength(2);
    expect(dnaRects[0].w).toBeCloseTo(dnaRects[1].w, 4);
    expect(dnaRects[0].w).toBeGreaterThan(0);

    // Clear recorded draws before running the ultra-long 9:16 export check
    probeCtx.fillTexts.length = 0;
    probeCtx.fillRects.length = 0;

    await exportBentoPng({
      stats: longStats,
      themeId: 'neon',
      ratio: '9:16',
      copyMode: 'roast',
      spotlight: 'nemesis',
      shareUrl: buildShareableWrappedUrl({
        cc: longStats.chessComHandle,
        li: longStats.lichessHandle,
        y: 2026,
        theme: 'neon',
      }),
    });

    // Nemesis sublabel, handle, and timezone were clamped with ellipsis
    const renderedTexts = probeCtx.fillTexts.map((t) => t.text);
    expect(renderedTexts.some((t) => t.startsWith('@Nemesis_') && t.endsWith('…'))).toBe(true);
    expect(renderedTexts.some((t) => t.startsWith('America/') && t.endsWith('…'))).toBe(true);
  });

  it('sanitizes non-ASCII and punctuation displayNames cleanly for export filenames', () => {
    expect(generateExportFilename('GM José Álvarez! ♔', 2026, '1:1')).toBe(
      'chess-wrapped-gm-jos-lvarez-2026-1x1.png',
    );
    expect(generateExportFilename('Магнус Карлсен', 2026, '9:16')).toBe(
      'chess-wrapped-player-2026-9x16.png',
    );
    expect(generateExportFilename('---///...', 2025, '1:1')).toBe(
      'chess-wrapped-player-2025-1x1.png',
    );
  });
});

describe('Gate 2 Probe 2: QR Matrix Structural Integrity & Theme WCAG Contrast', () => {
  it('validates QR timing patterns, dark module, and quiet zone even for ultra-long URLs', () => {
    const longHandle = 'VeryLongHandle_0123456789_ABCDEFGHIJKLMNOPQRSTUVWXYZ_End';
    const url = buildShareableWrappedUrl({
      cc: longHandle,
      li: `L_${longHandle}`,
      y: 2026,
      theme: 'midnight',
      origin: 'https://chesswrapped.com',
      pathname: '/wrapped/2026',
    });

    const qr = generateQrMatrix(url, 3);
    expect(qr.size).toBeGreaterThanOrEqual(21);
    expect(qr.totalSize).toBe(qr.size + 6);

    // Timing patterns along row 6 and col 6 between finder separators (indices 8..size-9)
    for (let i = 8; i < qr.size - 8; i++) {
      const expected = i % 2 === 0;
      expect(qr.modules[6][i], `Horizontal timing at col ${i}`).toBe(expected);
      expect(qr.modules[i][6], `Vertical timing at row ${i}`).toBe(expected);
    }

    // Mandatory ISO/IEC 18004 dark module at (size - 8, 8)
    expect(qr.modules[qr.size - 8][8]).toBe(true);
  });

  it('enforces dark-on-light QR contrast >= 7:1 and Editorial Gambit banner WCAG AA contrast', () => {
    for (const id of THEME_ORDER) {
      const theme = THEMES[id];
      const { fgColor, bgColor } = getQrThemeColors(theme);
      expect(getRelativeLuminance(bgColor)).toBeGreaterThan(getRelativeLuminance(fgColor));
      expect(getContrastRatio(fgColor, bgColor), `${id} QR contrast`).toBeGreaterThanOrEqual(7);

      const bannerLabelColor = getBannerLabelColor(theme);
      expect(
        getContrastRatio(bannerLabelColor, theme.bannerBg),
        `${id} Slot 6 banner label contrast`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('enforces WCAG AA >= 4.5 contrast for 9:16 Story PNG header archetype title on theme.bg across all 4 themes', async () => {
    const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
    const originalToBlob = HTMLCanvasElement.prototype.toBlob;

    try {
      Object.defineProperty(document, 'fonts', {
        configurable: true,
        value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
      });
      HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
        cb(new Blob(['ok'], { type: 'image/png' }));
      });

      const stats = makeStats({
        archetype: {
          id: 'bullet_addict',
          name: 'The 2 AM Bullet Addict',
          roast: 'Sleep is temporary; rating is forever.',
        },
      });

      for (const themeId of THEME_ORDER) {
        const probeCtx = createProbeCanvasContext();
        vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(probeCtx.ctx);

        await exportBentoPng({
          stats,
          themeId,
          ratio: '9:16',
          copyMode: 'roast',
          spotlight: 'flags_upset',
          shareUrl: `https://chesswrapped.com/?cc=Hikaru&y=2026&theme=${themeId}`,
        });

        const theme = THEMES[themeId];
        const headerTitleDraw = probeCtx.fillTexts.find(
          (t) => t.y === 172 && t.text === 'The 2 AM Bullet Addict',
        );
        expect(headerTitleDraw, `${themeId} 9:16 header archetype draw`).toBeDefined();

        const fg = String(headerTitleDraw!.fillStyle);
        const ratio = getContrastRatio(fg, theme.bg);
        expect(
          ratio,
          `${themeId} 9:16 header archetype contrast (${fg} on ${theme.bg})`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      vi.restoreAllMocks();
      if (originalFonts) {
        Object.defineProperty(document, 'fonts', originalFonts);
      }
      HTMLCanvasElement.prototype.toBlob = originalToBlob;
    }
  });
});

describe('Gate 2 Probe 3: Async Concurrency Lock, Font-Wait Ordering & 9:16 Bounds', () => {
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const originalShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share');
  const originalCanShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'canShare');
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    sfx.setEnabled(false);
    sfx.dispose();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    }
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
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  });

  it('awaits document.fonts.ready strictly before canvas creation and any Canvas 2D draw calls', async () => {
    const eventLog: string[] = [];
    let resolveFonts!: () => void;
    const fontsReady = new Promise<FontFaceSet>((resolve) => {
      resolveFonts = () => {
        eventLog.push('fontsReadyResolved');
        resolve({} as FontFaceSet);
      };
    });

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: fontsReady, forEach: vi.fn() },
    });

    const probeCtx = createProbeCanvasContext(eventLog);
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockImplementation(() => {
        eventLog.push('getContext');
        return probeCtx.ctx;
      });
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      eventLog.push('toBlob');
      cb(new Blob(['ok'], { type: 'image/png' }));
    });

    const exportPromise = exportBentoPng({
      stats: makeStats(),
      themeId: 'neon',
      ratio: '9:16',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com/?cc=Hikaru',
    });

    await Promise.resolve();
    expect(getContextSpy).not.toHaveBeenCalled();
    expect(eventLog).toEqual([]);

    resolveFonts();
    await exportPromise;

    expect(eventLog[0]).toBe('fontsReadyResolved');
    expect(eventLog[1]).toBe('getContext');
    expect(eventLog[2]).toBe('fillRect');
    expect(eventLog[eventLog.length - 1]).toBe('toBlob');
  });

  it('prevents concurrent exports via isExporting lock across 1:1, 9:16, and Web Share buttons and recovers cleanly after failure', async () => {
    let resolveFonts!: () => void;
    const pendingFonts = new Promise<FontFaceSet>((resolve) => {
      resolveFonts = () => resolve({} as FontFaceSet);
    });

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: pendingFonts, forEach: vi.fn() },
    });

    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn().mockResolvedValue(undefined),
    });
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn().mockReturnValue(true),
    });

    const probeCtx = createProbeCanvasContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(probeCtx.ctx);
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });
    URL.createObjectURL = vi.fn(() => 'blob:probe');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const onShowToast = vi.fn();
    render(
      createElement(BentoPreview, {
        stats: makeStats(),
        themeId: 'neon',
        activeHandles: { cc: 'Hikaru', li: '' },
        onSelectTheme: vi.fn(),
        onReplayStory: vi.fn(),
        onBackHome: vi.fn(),
        onShowToast,
      }),
    );

    const btn1x1 = screen.getByTestId('download-png-1-1-btn');
    const btn9x16 = screen.getByTestId('download-png-9-16-btn');
    const btnShare = screen.getByTestId('web-share-btn');

    // Click 1:1 while fonts promise is pending, then rapidly click 9:16 and Share
    fireEvent.click(btn1x1);
    expect(btn1x1).toBeDisabled();
    expect(btn9x16).toBeDisabled();
    expect(btnShare).toBeDisabled();

    fireEvent.click(btn9x16);
    fireEvent.click(btnShare);

    // Reject the first export by returning null from getContext once fonts resolve
    getContextSpy.mockReturnValueOnce(null);
    resolveFonts();

    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith(
        'Could not initialize 2D canvas context for PNG export.',
        'red',
      );
    });
    // Exactly 1 export attempt occurred despite 3 rapid clicks
    expect(getContextSpy).toHaveBeenCalledTimes(1);

    // Buttons must recover to enabled state and allow next export
    expect(btn1x1).not.toBeDisabled();
    expect(btn9x16).not.toBeDisabled();
    expect(btnShare).not.toBeDisabled();

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    fireEvent.click(btn9x16);
    await waitFor(() => {
      expect(onShowToast).toHaveBeenCalledWith('Exported 9:16 Story PNG (1080×1920)', 'lime');
    });
  });
});
