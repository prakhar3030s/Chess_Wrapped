import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends';
import { exportBentoPng, generateExportFilename } from '../src/export/bentoCanvasExporter';
import {
  computeItalicSerifSafeBounds,
  fitFontSizeToWidth,
  truncateCanvasText,
  wrapAndClampCanvasLines,
} from '../src/export/canvasGeometry';
import { dataUrlToPngBlob, loadExportAvatarImage } from '../src/export/canvasShared';
import { getContrastRatio } from '../src/themes/contrast';
import { THEMES } from '../src/themes/tokens';
import type { ChessWrappedStats, ThemeTokens } from '../src/types';
import {
  formatPlatformSplitText,
  getBannerLabelColor,
  getBentoCopyConfig,
} from '../src/utils/bentoCopy';
import { REQUIRED_FONT_SPECS, waitForFontsReady } from '../src/utils/fonts';
import { getQrThemeColors } from '../src/utils/qrCode';
import { copyShareLink, isWebShareSupported, shareWrappedCard } from '../src/utils/share';

function makeStats(overrides: Partial<ChessWrappedStats> = {}): ChessWrappedStats {
  return {
    ...structuredClone(SAMPLE_LEGENDS[0].stats),
    ...overrides,
  };
}

interface RecordedFillText {
  text: string;
  x: number;
  y: number;
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  textAlign: CanvasTextAlign;
}

interface RecordedMeasureCall {
  text: string;
  textAlign: CanvasTextAlign;
  font: string;
}

interface RecordedFillRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
}

interface RecordedRoundRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fillStyle: string | CanvasGradient | CanvasPattern;
  globalAlpha: number;
}

function createMockCanvasContext() {
  const fillTexts: RecordedFillText[] = [];
  const measureCalls: RecordedMeasureCall[] = [];
  const fillRects: RecordedFillRect[] = [];
  const filledRoundRects: RecordedRoundRect[] = [];
  const strokeRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  const drawImages: unknown[] = [];

  let currentFont = '500 16px "Space Grotesk", sans-serif';
  let currentFillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let currentStrokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let currentTextAlign: CanvasTextAlign = 'left';
  let currentGlobalAlpha = 1;
  let pendingRoundRect: { x: number; y: number; w: number; h: number } | null = null;

  const extractFontPx = (font: string): number => {
    const match = /(\d+(?:\.\d+)?)px/.exec(font);
    return match ? Number(match[1]) : 16;
  };

  const ctx = {
    get font() {
      return currentFont;
    },
    set font(val: string) {
      currentFont = val;
    },
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(val: string | CanvasGradient | CanvasPattern) {
      currentFillStyle = val;
    },
    get strokeStyle() {
      return currentStrokeStyle;
    },
    set strokeStyle(val: string | CanvasGradient | CanvasPattern) {
      currentStrokeStyle = val;
    },
    get textAlign() {
      return currentTextAlign;
    },
    set textAlign(val: CanvasTextAlign) {
      currentTextAlign = val;
    },
    lineWidth: 1,
    get globalAlpha() {
      return currentGlobalAlpha;
    },
    set globalAlpha(val: number) {
      currentGlobalAlpha = val;
    },
    textBaseline: 'top' as CanvasTextBaseline,
    measureText: vi.fn((text: string) => {
      measureCalls.push({ text, textAlign: currentTextAlign, font: currentFont });
      const px = extractFontPx(currentFont);
      const width = text.length * px * 0.54;
      const isItalic = currentFont.toLowerCase().includes('italic');
      const overhang = isItalic ? px * 0.12 : 0;
      return {
        width,
        actualBoundingBoxRight:
          currentTextAlign === 'center'
            ? width / 2 + overhang
            : currentTextAlign === 'right'
              ? overhang
              : width + overhang,
      } as TextMetrics;
    }),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fillRects.push({
        x,
        y,
        w,
        h,
        fillStyle: currentFillStyle,
        globalAlpha: currentGlobalAlpha,
      });
    }),
    strokeRect: vi.fn((x: number, y: number, w: number, h: number) => {
      strokeRects.push({ x, y, w, h });
    }),
    fillText: vi.fn((text: string, x: number, y: number) => {
      fillTexts.push({
        text,
        x,
        y,
        font: currentFont,
        fillStyle: currentFillStyle,
        textAlign: currentTextAlign,
      });
    }),
    drawImage: vi.fn((...args: unknown[]) => {
      drawImages.push(args);
    }),
    beginPath: vi.fn(() => {
      pendingRoundRect = null;
    }),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    roundRect: vi.fn((x: number, y: number, w: number, h: number) => {
      pendingRoundRect = { x, y, w, h };
    }),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(() => {
      if (pendingRoundRect) {
        filledRoundRects.push({
          ...pendingRoundRect,
          fillStyle: currentFillStyle,
          globalAlpha: currentGlobalAlpha,
        });
        pendingRoundRect = null;
      }
    }),
    stroke: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    fillTexts,
    measureCalls,
    fillRects,
    filledRoundRects,
    strokeRects,
    drawImages,
  };
}

describe('P3-M2: canvasGeometry clamping, wrapping, and italic-serif bounds', () => {
  const monoMeasure = (text: string) => text.length * 9;

  it('truncates ultra-long usernames, openings, and timezones within maxWidth with ellipsis', () => {
    const longHandle = '@ExtremelyLongGrandmasterChessComHandle_2026_Edition';
    const clampedHandle = truncateCanvasText(monoMeasure, longHandle, 180);
    expect(clampedHandle.endsWith('…')).toBe(true);
    expect(monoMeasure(clampedHandle)).toBeLessThanOrEqual(180);

    const longOpening = "Queen's Gambit Declined: Orthodox Defense, Main Line Rubinstein Variation";
    const clampedOpening = truncateCanvasText(monoMeasure, longOpening, 220);
    expect(clampedOpening.endsWith('…')).toBe(true);
    expect(monoMeasure(clampedOpening)).toBeLessThanOrEqual(220);

    const longTz = 'America/Argentina/ComodRivadavia_Extended_Zone';
    const clampedTz = truncateCanvasText(monoMeasure, longTz, 140);
    expect(clampedTz.endsWith('…')).toBe(true);
    expect(monoMeasure(clampedTz)).toBeLessThanOrEqual(140);

    expect(truncateCanvasText(monoMeasure, 'Short', 180)).toBe('Short');
    expect(truncateCanvasText(monoMeasure, 'Short', 0)).toBe('');
    expect(truncateCanvasText(monoMeasure, 'Short', 4)).toBe('');
    expect(truncateCanvasText(monoMeasure, '', 180)).toBe('');
  });

  it('wraps and clamps storyVerdict to maxLines with ellipsis on final line', () => {
    const longVerdict =
      'You played an absurd volume of late-night bullet chess, refused to resign dead positions, and still somehow climbed rating points.';
    const lines = wrapAndClampCanvasLines(monoMeasure, longVerdict, 320, 2);

    expect(lines.length).toBe(2);
    for (const line of lines) {
      expect(monoMeasure(line)).toBeLessThanOrEqual(320);
    }
    expect(lines[1].endsWith('…')).toBe(true);

    const unbreakableWord = 'SupercalifragilisticexpialidociousOpeningVariation';
    const singleWordWrapped = wrapAndClampCanvasLines(monoMeasure, unbreakableWord, 150, 2);
    expect(singleWordWrapped).toHaveLength(1);
    expect(singleWordWrapped[0].endsWith('…')).toBe(true);
    expect(monoMeasure(singleWordWrapped[0])).toBeLessThanOrEqual(150);

    expect(wrapAndClampCanvasLines(monoMeasure, longVerdict, 320, 0)).toEqual([]);
  });

  it('shrinks font size with fitFontSizeToWidth and clamps at minFontSize if still overflowing', () => {
    const fit = fitFontSizeToWidth({
      text: '1,234,567',
      startFontSize: 56,
      minFontSize: 28,
      maxWidth: 210,
      measureAtSize: (size, candidate) => candidate.length * size * 0.6,
    });
    expect(fit.fontSize).toBeLessThan(56);
    expect(fit.fontSize).toBeGreaterThanOrEqual(28);
    expect(fit.text).toBe('1,234,567');

    const extremeFit = fitFontSizeToWidth({
      text: '999,999,999,999,999',
      startFontSize: 56,
      minFontSize: 28,
      maxWidth: 160,
      measureAtSize: (size, candidate) => candidate.length * size * 0.6,
    });
    expect(extremeFit.fontSize).toBe(28);
    expect(extremeFit.text.endsWith('…')).toBe(true);
    expect(extremeFit.text.length * 28 * 0.6).toBeLessThanOrEqual(160);
  });

  it('prevents right-edge italic-serif clipping at both 1:1 and 9:16 widths', () => {
    const titles = [
      'The 2 AM Bullet Addict',
      'High-Volume Competitor',
      'Time-Scramble Tactician',
      'The Unstoppable Midnight Tactical Blitzer',
    ];

    for (const title of titles) {
      // 1:1 Bento Banner bounds (cardSize = 1080 -> w = 1008, x0 = 36)
      const bounds1x1 = computeItalicSerifSafeBounds({
        boxX: 36,
        boxWidth: 1008,
        leftReservedWidth: 180,
        startFontSize: 42,
        minFontSize: 24,
        innerPad: 20,
        text: title,
        measureText: (fontSize, candidate) => {
          const width = candidate.length * fontSize * 0.55;
          return {
            width,
            actualBoundingBoxRight: width + fontSize * 0.14,
          };
        },
      });
      expect(bounds1x1.drawnRight, `1:1 right wall for ${title}`).toBeLessThanOrEqual(
        36 + 1008 - 12,
      );
      expect(bounds1x1.drawnLeft, `1:1 left reserve for ${title}`).toBeGreaterThanOrEqual(
        36 + 20 + 180,
      );

      // 9:16 Story Header bounds (boxX = 40, boxWidth = 1000)
      const bounds9x16 = computeItalicSerifSafeBounds({
        boxX: 40,
        boxWidth: 1000,
        leftReservedWidth: 0,
        startFontSize: 80,
        minFontSize: 48,
        innerPad: 32,
        text: title,
        measureText: (fontSize, candidate) => {
          const width = candidate.length * fontSize * 0.55;
          return {
            width,
            actualBoundingBoxRight: width + fontSize * 0.14,
          };
        },
      });
      expect(bounds9x16.drawnRight, `9:16 right wall for ${title}`).toBeLessThanOrEqual(
        40 + 1000 - 12,
      );
      expect(bounds9x16.drawnLeft, `9:16 left wall for ${title}`).toBeGreaterThanOrEqual(40 + 32);
    }
  });
});

describe('P3-M2: generateExportFilename & exportBentoPng', () => {
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;
  const originalToDataURL = HTMLCanvasElement.prototype.toDataURL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    }
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
    HTMLCanvasElement.prototype.toDataURL = originalToDataURL;
  });

  it('sanitizes filenames and falls back to "player" when displayName has no alphanumerics', () => {
    expect(generateExportFilename('GM Hikaru!', 2026, '1:1')).toBe(
      'chess-wrapped-gm-hikaru-2026-1x1.png',
    );
    expect(generateExportFilename('***@@@', 2025, '9:16')).toBe(
      'chess-wrapped-player-2025-9x16.png',
    );
    expect(generateExportFilename('', 2026, '1:1')).toBe('chess-wrapped-player-2026-1x1.png');
  });

  it('awaits document.fonts.ready before drawing 1080x1080 PNG and uses monogram without drawImage', async () => {
    let resolveFonts!: () => void;
    const fontsReadyPromise = new Promise<FontFaceSet>((resolve) => {
      resolveFonts = () => resolve({} as FontFaceSet);
    });

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: fontsReadyPromise,
        forEach: vi.fn(),
      },
    });

    const mockCanvasCtx = createMockCanvasContext();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(mockCanvasCtx.ctx);

    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png-bytes-1x1'], { type: 'image/png' }));
    });

    const stats = makeStats({
      displayName: 'Hikaru',
      avatarUrl: 'https://images.chesscomfiles.com/uploads/user/hikaru.jpg',
      monogram: 'HK',
      chessComGames: 8940,
      lichessGames: 1480,
    });

    const exportPromise = exportBentoPng({
      stats,
      themeId: 'neon',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com/?cc=Hikaru&y=2026&theme=neon',
    });

    // Wait a microtask to ensure exportBentoPng is suspended on fonts.ready
    await Promise.resolve();
    expect(getContextSpy).not.toHaveBeenCalled();

    resolveFonts();
    const result = await exportPromise;

    expect(getContextSpy).toHaveBeenCalledWith('2d');
    expect(result.width).toBe(1080);
    expect(result.height).toBe(1080);
    expect(result.blob.type).toBe('image/png');
    expect(result.filename).toBe('chess-wrapped-hikaru-2026-1x1.png');
    expect(result.fontsReady).toBe(true);
    expect(result.fontsTimedOut).toBe(false);

    // When image loading is unavailable/offline, falls back cleanly to monogram without drawImage
    expect(mockCanvasCtx.drawImages).toHaveLength(0);

    const renderedStrings = mockCanvasCtx.fillTexts.map((t) => t.text);
    expect(renderedStrings).toContain('HK');
    expect(renderedStrings).toContain(formatPlatformSplitText(stats));
    expect(renderedStrings.some((t) => t.includes('/GAME'))).toBe(true);
    expect(renderedStrings.some((t) => t.includes('/GM'))).toBe(false);
  });

  it('exports 1080x1920 9:16 Story PNG with header <= 320 and dark-on-light QR modules in footer', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.resolve({} as FontFaceSet),
        forEach: vi.fn(),
      },
    });

    const mockCanvasCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvasCtx.ctx);

    // Also exercise dataURL fallback when toBlob is absent
    HTMLCanvasElement.prototype.toBlob =
      undefined as unknown as typeof HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/png;base64,iVBORw0KGgo=');

    const stats = makeStats({
      archetype: {
        id: 'bullet_addict',
        name: 'The Unstoppable 2 AM Bullet Addict Champion',
        roast:
          'You queued three hundred midnight bullet games, flagged your way out of lost endgames, and still clicked New Game.',
      },
    });

    const result = await exportBentoPng({
      stats,
      themeId: 'editorial',
      ratio: '9:16',
      copyMode: 'roast',
      spotlight: 'nemesis',
      shareUrl: 'https://chesswrapped.com/?cc=Hikaru&y=2026&theme=editorial',
    });

    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);
    expect(result.blob.type).toBe('image/png');

    // Header text (MY 2026 IN 64 SQUARES, archetypeTitle, and <=2 verdict lines) strictly <= 320
    const headerTitle = mockCanvasCtx.fillTexts.find(
      (t) => t.text === `MY ${stats.year} IN 64 SQUARES`,
    );
    expect(headerTitle).toBeDefined();
    expect(headerTitle!.y).toBe(88);

    // Italic-serif SafeBounds measurement must NOT happen with textAlign === 'center'
    const centeredItalicMeasures = mockCanvasCtx.measureCalls.filter(
      (m) => m.textAlign === 'center' && m.font.toLowerCase().includes('italic'),
    );
    expect(centeredItalicMeasures).toHaveLength(0);

    const headerArchetype = mockCanvasCtx.fillTexts.find((t) => t.y === 172);
    expect(headerArchetype).toBeDefined();
    expect(headerArchetype!.text.length).toBeGreaterThan(0);

    // Editorial 9:16 header archetype must have WCAG AA contrast against THEMES.editorial.bg (not #F4F1EA on #F4F1EA)
    expect(String(headerArchetype!.fillStyle).toLowerCase()).not.toBe(
      THEMES.editorial.bg.toLowerCase(),
    );
    expect(
      getContrastRatio(String(headerArchetype!.fillStyle), THEMES.editorial.bg),
    ).toBeGreaterThanOrEqual(4.5);

    // Verify rendered centered headerArchetype fits strictly inside [0, 1080 - 12]
    const pxMatch = /(\d+(?:\.\d+)?)px/.exec(headerArchetype!.font);
    const renderedPx = pxMatch ? Number(pxMatch[1]) : 80;
    const renderedWidth = headerArchetype!.text.length * renderedPx * 0.54;
    const renderedOverhang = renderedPx * 0.12;
    expect(headerArchetype!.x - renderedWidth / 2).toBeGreaterThanOrEqual(0);
    expect(headerArchetype!.x + renderedWidth / 2 + renderedOverhang).toBeLessThanOrEqual(
      1080 - 12,
    );

    const verdictTexts = mockCanvasCtx.fillTexts.filter((t) => t.y >= 228 && t.y < 320);
    expect(verdictTexts.length).toBeGreaterThanOrEqual(1);
    expect(verdictTexts.length).toBeLessThanOrEqual(2);
    for (const vt of verdictTexts) {
      expect(vt.y + 28).toBeLessThanOrEqual(320);
    }

    // QR modules drawn inside 164x164 footer bounds (x in [876, 1040], y in [1538, 1702])
    const qrColors = getQrThemeColors(THEMES.editorial);
    const qrBgRect = mockCanvasCtx.fillRects.find(
      (r) => r.x === 876 && r.y === 1538 && r.w === 164 && r.h === 164,
    );
    expect(qrBgRect?.fillStyle).toBe(qrColors.bgColor);

    const qrModuleRects = mockCanvasCtx.fillRects.filter(
      (r) =>
        r.fillStyle === qrColors.fgColor &&
        r.x >= 876 &&
        r.x + r.w <= 1040 &&
        r.y >= 1538 &&
        r.y + r.h <= 1702 &&
        r.w < 20,
    );
    expect(qrModuleRects.length).toBeGreaterThan(100);
  });

  it('proceeds cleanly with fontsTimedOut=true when font readiness times out', async () => {
    const neverResolving = new Promise<FontFaceSet>(() => {});
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: neverResolving,
        forEach: vi.fn(),
      },
    });

    const mockCanvasCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvasCtx.ctx);
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });

    const result = await exportBentoPng({
      stats: makeStats(),
      themeId: 'felt',
      ratio: '1:1',
      copyMode: 'clean',
      spotlight: 'color_split',
      shareUrl: 'https://chesswrapped.com',
      fontTimeoutMs: 10,
    });

    expect(result.fontsReady).toBe(false);
    expect(result.fontsTimedOut).toBe(true);
    expect(result.blob.type).toBe('image/png');
  });

  it('distributes Opening DNA bar segments equally when openings exist with all pct === 0 (DOM parity)', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.resolve({} as FontFaceSet),
        forEach: vi.fn(),
      },
    });

    const mockCanvasCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvasCtx.ctx);
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });

    const stats = makeStats({
      openings: [
        { name: 'Sicilian Defense', games: 1, wins: 1, draws: 0, losses: 0, pct: 0, winRate: 100 },
        { name: 'French Defense', games: 1, wins: 0, draws: 0, losses: 1, pct: 0, winRate: 0 },
      ],
    });

    await exportBentoPng({
      stats,
      themeId: 'neon',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });

    const seg0 = mockCanvasCtx.fillRects.find(
      (r) => r.h === 22 && r.fillStyle === THEMES.neon.dnaColors[0],
    );
    const seg1 = mockCanvasCtx.fillRects.find(
      (r) => r.h === 22 && r.fillStyle === THEMES.neon.dnaColors[1],
    );

    expect(seg0).toBeDefined();
    expect(seg1).toBeDefined();
    expect(seg0!.w).toBeGreaterThan(0);
    expect(seg1!.w).toBeCloseTo(seg0!.w, 4);
    expect(seg0!.w + seg1!.w).toBeCloseTo(1008 - 36, 4);
  });
});

describe('P2-M2: Canvas Shared Helpers, Fonts.load, DOM-vs-PNG Parity & Avatar Proxying', () => {
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
  const originalToBlob = HTMLCanvasElement.prototype.toBlob;

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    }
    HTMLCanvasElement.prototype.toBlob = originalToBlob;
  });

  it('decodes data URLs to PNG Blob purely via atob without Node Buffer', async () => {
    const regularBlob = dataUrlToPngBlob('data:image/png;base64,iVBORw0KGgo=');
    expect(regularBlob).toBeInstanceOf(Blob);
    expect(regularBlob.type).toBe('image/png');
    expect(regularBlob.size).toBe(8);
    const regularBytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
      reader.readAsArrayBuffer(regularBlob);
    });
    expect(Array.from(regularBytes)).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    vi.stubGlobal('Buffer', undefined);
    vi.stubGlobal(
      'Blob',
      class FakeBlob {
        parts: BlobPart[];
        type: string;
        constructor(parts: BlobPart[], options?: BlobPropertyBag) {
          this.parts = parts;
          this.type = options?.type ?? '';
        }
      },
    );
    const noBufferBlob = dataUrlToPngBlob('data:image/png;base64,iVBORw0KGgo=') as unknown as {
      parts: BlobPart[];
      type: string;
    };
    expect(noBufferBlob.type).toBe('image/png');
    expect(Array.from(noBufferBlob.parts[0] as Uint8Array)).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });

  it('invokes document.fonts.load for required font specs when present and tolerates mocks without .load', async () => {
    const loadSpy = vi.fn((spec: string) => {
      if (spec.includes('Instrument Serif')) {
        return Promise.reject(new Error('font load failed'));
      }
      return Promise.resolve([]);
    });

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        load: loadSpy,
        ready: Promise.resolve({} as FontFaceSet),
        forEach: vi.fn(),
      },
    });

    const withLoad = await waitForFontsReady(500);
    expect(withLoad.ready).toBe(true);
    expect(loadSpy).toHaveBeenCalledTimes(REQUIRED_FONT_SPECS.length);
    for (const spec of REQUIRED_FONT_SPECS) {
      expect(loadSpy).toHaveBeenCalledWith(spec);
    }

    // JSDOM mock without .load continues passing
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.resolve({} as FontFaceSet),
        forEach: vi.fn(),
      },
    });
    const withoutLoad = await waitForFontsReady(500);
    expect(withoutLoad.ready).toBe(true);
  });

  it('proxies https:// avatars via /api/avatar, loads /avatars/* directly, and renders clipped avatars in all 5 Bento layouts', async () => {
    const createdInstances: Array<{
      crossOrigin: string | null;
      src: string;
      naturalWidth: number;
      naturalHeight: number;
      onload: (() => void) | null;
      onerror: (() => void) | null;
    }> = [];

    let shouldFail = false;
    let shouldHang = false;

    class MockImage {
      crossOrigin: string | null = null;
      private _src = '';
      naturalWidth = 128;
      naturalHeight = 128;
      width = 128;
      height = 128;
      complete = false;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor() {
        createdInstances.push(this);
      }

      get src() {
        return this._src;
      }
      set src(val: string) {
        this._src = val;
        if (shouldHang) return;
        queueMicrotask(() => {
          if (shouldFail) {
            this.onerror?.();
          } else {
            this.complete = true;
            this.onload?.();
          }
        });
      }
    }

    vi.stubGlobal('Image', MockImage);

    // 1. External https URL routes through /api/avatar proxy
    const proxiedImg = await loadExportAvatarImage(
      'https://images.chesscomfiles.com/uploads/user/hikaru.jpg',
    );
    expect(proxiedImg).not.toBeNull();
    expect(createdInstances[0].crossOrigin).toBe('anonymous');
    expect(createdInstances[0].src).toBe(
      '/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fuploads%2Fuser%2Fhikaru.jpg',
    );

    // 2. Local /avatars/ SVG loads directly
    const localImg = await loadExportAvatarImage('/avatars/hikaru.svg');
    expect(localImg).not.toBeNull();
    expect(createdInstances[1].crossOrigin).toBe('anonymous');
    expect(createdInstances[1].src).toBe('/avatars/hikaru.svg');

    // 3. Rejects unsafe/empty URLs without instantiating Image
    const countBeforeUnsafe = createdInstances.length;
    expect(await loadExportAvatarImage('')).toBeNull();
    expect(await loadExportAvatarImage('javascript:alert(1)')).toBeNull();
    expect(await loadExportAvatarImage('http://insecure.example/a.png')).toBeNull();
    expect(createdInstances).toHaveLength(countBeforeUnsafe);

    // 4. Error & timeout safely resolve null
    shouldFail = true;
    expect(await loadExportAvatarImage('https://images.chesscomfiles.com/fail.png')).toBeNull();
    shouldFail = false;

    shouldHang = true;
    expect(await loadExportAvatarImage('https://images.chesscomfiles.com/slow.png', 10)).toBeNull();
    shouldHang = false;

    // 5. All 5 Bento layouts call ctx.drawImage when avatar loads, and fall back to monogram on error
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });

    const layoutThemes = [
      'neon',
      'pop-bento',
      'terminal-emerald',
      'hot-poster',
      'carbon-glass',
    ] as const;

    for (const themeId of layoutThemes) {
      const mockCanvasCtx = createMockCanvasContext();
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvasCtx.ctx);

      await exportBentoPng({
        stats: makeStats({
          avatarUrl: 'https://images.chesscomfiles.com/uploads/user/hikaru.jpg',
          monogram: 'HN',
        }),
        themeId,
        ratio: '1:1',
        copyMode: 'roast',
        spotlight: 'flags_upset',
        shareUrl: 'https://chesswrapped.com',
      });
      expect(mockCanvasCtx.drawImages.length, `${themeId} should draw avatar`).toBeGreaterThan(0);
    }

    // Fallback to monogram on error
    shouldFail = true;
    const fallbackCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fallbackCtx.ctx);
    await exportBentoPng({
      stats: makeStats({
        avatarUrl: 'https://images.chesscomfiles.com/uploads/user/hikaru.jpg',
        monogram: 'HN',
      }),
      themeId: 'carbon-glass',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });
    expect(fallbackCtx.drawImages).toHaveLength(0);
    expect(fallbackCtx.fillTexts.map((t) => t.text)).toContain('HN');
  });

  it('Pop Bento Clean mode renders winRate and 0 filled pips on 0-day streak (DOM parity)', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });

    const mockCanvasCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvasCtx.ctx);

    const stats = makeStats({
      winRate: 63,
      heatmapMatrix: new Array(371).fill(0),
    });

    await exportBentoPng({
      stats,
      themeId: 'pop-bento',
      ratio: '1:1',
      copyMode: 'clean',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });

    const rendered = mockCanvasCtx.fillTexts.map((t) => t.text);
    expect(rendered).toContain('WIN RATE • STREAK');
    expect(rendered).toContain('63%');
    expect(rendered).toContain('Best streak: 0 days');

    // All 7 streak pips (h === 30) must have globalAlpha === 0.25 (0 filled pips)
    const pips = mockCanvasCtx.filledRoundRects.filter((r) => Math.abs(r.h - 30) < 0.01);
    expect(pips).toHaveLength(7);
    expect(pips.every((p) => p.globalAlpha === 0.25)).toBe(true);
  });

  it('Editorial Poster renders copy.archetypeTitle / copy.bannerLabel and shrinks overflowing large headings via fitFontSizeToWidth', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: { ready: Promise.resolve({} as FontFaceSet), forEach: vi.fn() },
    });
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => {
      cb(new Blob(['png'], { type: 'image/png' }));
    });

    const largeStats = makeStats({
      totalGames: 123456789012345,
      peakRating: 9876543,
      hoursPlayed: 54321,
      archetype: {
        id: 'bullet_addict',
        name: 'The Unstoppable Midnight Tactical Blitzer',
        roast: 'Too many bullet games.',
      },
    });
    const cleanCopy = getBentoCopyConfig(largeStats, 'clean');

    // Editorial Poster: archetypeTitle + bannerLabel + shrunk 76px rule row value
    const editorialCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(editorialCtx.ctx);
    await exportBentoPng({
      stats: largeStats,
      themeId: 'hot-poster',
      ratio: '1:1',
      copyMode: 'clean',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });
    const editorialTexts = editorialCtx.fillTexts.map((t) => t.text);
    expect(editorialTexts).toContain(cleanCopy.archetypeTitle);
    expect(editorialTexts).toContain(cleanCopy.bannerLabel);
    const editorialGamesDraw = editorialCtx.fillTexts.find((t) => t.text === '123,456,789,012,345');
    expect(editorialGamesDraw).toBeDefined();
    const editorialPx = Number(/(\d+)px/.exec(editorialGamesDraw!.font)?.[1] ?? 76);
    expect(editorialPx).toBeLessThan(76);

    // Pop Bento: 72px games heading shrinks cleanly without truncating 123,456,789,012,345
    const popCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(popCtx.ctx);
    await exportBentoPng({
      stats: largeStats,
      themeId: 'pop-bento',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });
    const popGamesDraw = popCtx.fillTexts.find((t) => t.text === '123,456,789,012,345');
    expect(popGamesDraw).toBeDefined();
    const popPx = Number(/(\d+)px/.exec(popGamesDraw!.font)?.[1] ?? 72);
    expect(popPx).toBeLessThan(72);

    // Hero Grid: 130px hero games heading shrinks cleanly
    const heroCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(heroCtx.ctx);
    await exportBentoPng({
      stats: largeStats,
      themeId: 'terminal-emerald',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });
    const heroGamesDraw = heroCtx.fillTexts.find((t) => t.text === '123,456,789,012,345');
    expect(heroGamesDraw).toBeDefined();
    const heroPx = Number(/(\d+)px/.exec(heroGamesDraw!.font)?.[1] ?? 130);
    expect(heroPx).toBeLessThan(130);

    // Carbon Glass: 34px tile value shrinks cleanly for long archetype title
    const carbonCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(carbonCtx.ctx);
    await exportBentoPng({
      stats: largeStats,
      themeId: 'carbon-glass',
      ratio: '1:1',
      copyMode: 'roast',
      spotlight: 'flags_upset',
      shareUrl: 'https://chesswrapped.com',
    });
    const carbonClassDraw = carbonCtx.fillTexts.find(
      (t) => t.text === 'The Unstoppable Midnight Tactical Blitzer',
    );
    expect(carbonClassDraw).toBeDefined();
    const carbonPx = Number(/(\d+)px/.exec(carbonClassDraw!.font)?.[1] ?? 34);
    expect(carbonPx).toBeLessThan(34);
  });

  it('reads ThemeTokens bannerLabelColor and qrBgColor/qrFgColor without theme-id branches', () => {
    const customTheme: ThemeTokens = {
      ...THEMES.neon,
      bannerLabelColor: '#ABCDEF',
      qrBgColor: '#123456',
      qrFgColor: '#FEDCBA',
    };
    expect(getBannerLabelColor(customTheme)).toBe('#ABCDEF');
    expect(getQrThemeColors(customTheme)).toEqual({
      bgColor: '#123456',
      fgColor: '#FEDCBA',
    });
  });
});

describe('P3-M2: copyShareLink, isWebShareSupported & shareWrappedCard', () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const originalShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share');
  const originalCanShareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'canShare');
  const originalExecCommand = document.execCommand;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalClipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
    } else {
      delete (navigator as unknown as Record<string, unknown>).clipboard;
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
    document.execCommand = originalExecCommand;
  });

  it('copies link via navigator.clipboard.writeText and falls back to document.execCommand', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const okClipboard = await copyShareLink('https://chesswrapped.com/?cc=Hikaru');
    expect(okClipboard).toBe(true);
    expect(writeText).toHaveBeenCalledWith('https://chesswrapped.com/?cc=Hikaru');

    // Fallback to execCommand when clipboard.writeText rejects
    const failingWriteText = vi.fn().mockRejectedValue(new Error('Permission denied'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: failingWriteText },
    });
    const execMock = vi.fn().mockReturnValue(true);
    document.execCommand = execMock;

    const okFallback = await copyShareLink('https://chesswrapped.com/?cc=Magnus');
    expect(okFallback).toBe(true);
    expect(execMock).toHaveBeenCalledWith('copy');

    // Returns false when both clipboard and execCommand fail
    document.execCommand = vi.fn().mockReturnValue(false);
    expect(await copyShareLink('https://chesswrapped.com')).toBe(false);
  });

  it('handles Web Share API file sharing, URL fallback, AbortError cancellation, and unsupported state', async () => {
    delete (navigator as unknown as Record<string, unknown>).share;
    expect(isWebShareSupported()).toBe(false);

    const sampleFile = new File(['png'], 'wrapped.png', { type: 'image/png' });
    const unsupportedRes = await shareWrappedCard({
      file: sampleFile,
      title: 'Chess Wrapped',
      text: 'Summary',
      url: 'https://chesswrapped.com',
    });
    expect(unsupportedRes).toEqual({ ok: false, method: 'unsupported' });

    // 1. Shares PNG file when canShare({ files }) returns true
    const shareMock = vi.fn().mockResolvedValue(undefined);
    const canShareMock = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'share', { configurable: true, value: shareMock });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShareMock });
    expect(isWebShareSupported()).toBe(true);

    const fileRes = await shareWrappedCard({
      file: sampleFile,
      title: 'Chess Wrapped',
      text: 'Summary',
      url: 'https://chesswrapped.com',
    });
    expect(fileRes).toEqual({ ok: true, method: 'files' });
    expect(shareMock).toHaveBeenCalledWith({
      title: 'Chess Wrapped',
      text: 'Summary',
      url: 'https://chesswrapped.com',
      files: [sampleFile],
    });

    // 2. Falls back to URL-only share when canShare({ files }) is false
    shareMock.mockClear();
    canShareMock.mockReturnValue(false);
    const urlRes = await shareWrappedCard({
      file: sampleFile,
      title: 'Chess Wrapped',
      text: 'Summary',
      url: 'https://chesswrapped.com',
    });
    expect(urlRes).toEqual({ ok: true, method: 'url' });
    expect(shareMock).toHaveBeenCalledWith({
      title: 'Chess Wrapped',
      text: 'Summary',
      url: 'https://chesswrapped.com',
    });

    // 3. Silently handles user-cancelled AbortError
    canShareMock.mockReturnValue(true);
    shareMock.mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'));
    const cancelRes = await shareWrappedCard({
      file: sampleFile,
      title: 'Chess Wrapped',
      text: 'Summary',
      url: 'https://chesswrapped.com',
    });
    expect(cancelRes).toEqual({ ok: false, method: 'cancelled' });

    // 4. Surfaces unexpected error when URL fallback rejects with non-AbortError
    canShareMock.mockReturnValue(false);
    shareMock.mockRejectedValueOnce(new Error('Share target failed'));
    const errRes = await shareWrappedCard({
      file: sampleFile,
      title: 'Chess Wrapped',
      text: 'Summary',
      url: 'https://chesswrapped.com',
    });
    expect(errRes).toEqual({
      ok: false,
      method: 'error',
      error: 'Share target failed',
    });
  });
});
