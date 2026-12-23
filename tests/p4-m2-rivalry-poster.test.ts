import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDefaultSeasonYear } from '../src/config/season';
import { SITE_URL } from '../src/config/site';
import { getLegendOpponents, getSampleLegendById } from '../src/data/sampleLegends';
import { computeRivalryComparison } from '../src/engine/rivalry';
import {
  exportRivalryPosterPng,
  generateRivalryExportFilename,
} from '../src/export/rivalryPosterExporter';
import { getContrastRatio } from '../src/themes/contrast';
import { THEMES } from '../src/themes/tokens';
import type { ChessWrappedStats, RivalryComparisonResult, ThemeId } from '../src/types';
import { getQrThemeColors } from '../src/utils/qrCode';
import {
  buildRivalrySearchParams,
  buildShareableRivalryUrl,
  buildShareableWrappedUrl,
  buildWrappedSearchParams,
  parseRivalrySearchParams,
  parseWrappedSearchParams,
  syncRivalryUrlSearchParams,
  syncUrlSearchParams,
} from '../src/utils/urlParams';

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
}

function createMockCanvasContext() {
  const fillTexts: RecordedFillText[] = [];
  const measureCalls: RecordedMeasureCall[] = [];
  const fillRects: RecordedFillRect[] = [];
  const strokeRects: Array<{ x: number; y: number; w: number; h: number }> = [];
  const drawImages: unknown[] = [];

  let currentFont = '500 16px "Space Grotesk", sans-serif';
  let currentFillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let currentStrokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  let currentTextAlign: CanvasTextAlign = 'left';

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
    globalAlpha: 1,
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
      fillRects.push({ x, y, w, h, fillStyle: currentFillStyle });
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
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    fillTexts,
    measureCalls,
    fillRects,
    strokeRects,
    drawImages,
  };
}

function makeLegendComparison(): RivalryComparisonResult {
  const hikaru = getSampleLegendById('hikaru')!;
  const gotham = getSampleLegendById('gotham')!;
  return computeRivalryComparison({
    year: 2026,
    p1: {
      stats: structuredClone(hikaru.stats),
      opponents: getLegendOpponents('hikaru'),
      source: 'legend',
    },
    p2: {
      stats: structuredClone(gotham.stats),
      opponents: getLegendOpponents('gotham'),
      source: 'legend',
    },
  });
}

describe('Phase 4 M2: generateRivalryExportFilename & exportRivalryPosterPng', () => {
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

  it('sanitizes filenames with vs separator, year, ratio tags (1x1 / 9x16), and fallbacks', () => {
    expect(generateRivalryExportFilename('GM Hikaru!', 'GothamChess', 2026, '1:1')).toBe(
      'chess-rivalry-gm-hikaru-vs-gothamchess-2026-1x1.png',
    );
    expect(generateRivalryExportFilename('Magnus_Carlsen', '@EricRosen', 2025, '9:16')).toBe(
      'chess-rivalry-magnus-carlsen-vs-ericrosen-2025-9x16.png',
    );
    expect(generateRivalryExportFilename('***@@@', '   ', 2026, '1:1')).toBe(
      'chess-rivalry-player-1-vs-player-2-2026-1x1.png',
    );
  });

  it('awaits waitForFontsReady before getContext("2d"), draws 1:1 1080x1080 with monograms and zero drawImage calls', async () => {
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
      cb(new Blob(['rivalry-png-1x1'], { type: 'image/png' }));
    });

    const comparison = makeLegendComparison();
    const exportPromise = exportRivalryPosterPng({
      comparison,
      themeId: 'neon',
      ratio: '1:1',
      shareUrl: 'https://chesswrapped.com/?mode=rivalry&p1cc=Hikaru&p2cc=GothamChess&y=2026',
    });

    // Must suspend on waitForFontsReady before touching canvas context
    await Promise.resolve();
    expect(getContextSpy).not.toHaveBeenCalled();

    resolveFonts();
    const result = await exportPromise;

    expect(getContextSpy).toHaveBeenCalledWith('2d');
    expect(result.width).toBe(1080);
    expect(result.height).toBe(1080);
    expect(result.blob.type).toBe('image/png');
    expect(result.filename).toBe('chess-rivalry-hikaru-nakamura-vs-gothamchess-2026-1x1.png');
    expect(result.fontsReady).toBe(true);
    expect(result.fontsTimedOut).toBe(false);

    // Zero drawImage calls (monograms only)
    expect(mockCanvasCtx.drawImages).toHaveLength(0);

    const rendered = mockCanvasCtx.fillTexts.map((t) => t.text);
    expect(rendered).toContain(comparison.p1.monogram);
    expect(rendered).toContain(comparison.p2.monogram);
    expect(rendered).toContain('18 \u2013 1 \u2013 2');
    expect(rendered).toContain('BULLET');
    expect(rendered).toContain('BLITZ');
    expect(rendered).toContain('RAPID');
    expect(rendered).toContain(`${comparison.compatibility.score}%`);
    expect(rendered).toContain(`${comparison.compatibility.chaosScore}%`);
    expect(rendered).toContain('PEAK ELO & VOLUME');
    expect(rendered).toContain('MIDNIGHT TILT (00-05H)');
    expect(rendered).toContain('FLAG KINGS');
    expect(rendered).toContain('OPENING CLASH');
    expect(rendered).toContain('DEMO SNAPSHOT • ILLUSTRATIVE DATA');
    expect(rendered).toContain('DEMO SNAPSHOT • ILLUSTRATIVE MATCHUP');
    expect(rendered).toContain('DEMO RIVALRY VERDICT (ILLUSTRATIVE)');
    expect(rendered.some((t) => /\bGAMES\b/.test(t))).toBe(true);
    expect(rendered.some((t) => /\bGM\b/.test(t))).toBe(false);
  });

  it('draws 9:16 1080x1920 poster with header, centered 1000x1000 card at (40,340), and dark-on-light QR footer', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.resolve({} as FontFaceSet),
        forEach: vi.fn(),
      },
    });

    const mockCanvasCtx = createMockCanvasContext();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCanvasCtx.ctx);

    // Exercise dataURL fallback when toBlob is absent
    HTMLCanvasElement.prototype.toBlob =
      undefined as unknown as typeof HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/png;base64,iVBORw0KGgo=');

    const comparison = makeLegendComparison();
    const shareUrl =
      'https://chesswrapped.com/?mode=rivalry&p1cc=Hikaru&p2cc=GothamChess&y=2026&theme=editorial';

    const result = await exportRivalryPosterPng({
      comparison,
      themeId: 'editorial',
      ratio: '9:16',
      shareUrl,
    });

    expect(result.width).toBe(1080);
    expect(result.height).toBe(1920);
    expect(result.blob.type).toBe('image/png');
    expect(result.filename).toBe('chess-rivalry-hikaru-nakamura-vs-gothamchess-2026-9x16.png');
    expect(mockCanvasCtx.drawImages).toHaveLength(0);

    // Tall header contract
    const eyebrow = mockCanvasCtx.fillTexts.find(
      (t) => t.text === 'CHESS WRAPPED // RIVALRY FIGHT POSTER',
    );
    expect(eyebrow).toBeDefined();
    expect(eyebrow!.y).toBeLessThanOrEqual(320);
    expect(mockCanvasCtx.fillTexts.map((t) => t.text)).toContain(
      'DEMO SNAPSHOT • ILLUSTRATIVE DATA',
    );

    // Italic serif SafeBounds measurement must NOT happen with textAlign === 'center'
    const centeredItalicMeasures = mockCanvasCtx.measureCalls.filter(
      (m) => m.textAlign === 'center' && m.font.toLowerCase().includes('italic'),
    );
    expect(centeredItalicMeasures).toHaveLength(0);

    // Headline contrast check on editorial background
    const headerHeadline = mockCanvasCtx.fillTexts.find((t) => t.y === 166);
    expect(headerHeadline).toBeDefined();
    expect(
      getContrastRatio(String(headerHeadline!.fillStyle), THEMES.editorial.bg),
    ).toBeGreaterThanOrEqual(4.5);

    // Centered 1000x1000 card background rect at (40, 340)
    const cardBgRect = mockCanvasCtx.fillRects.find(
      (r) => r.x === 40 && r.y === 340 && r.w === 1000 && r.h === 1000,
    );
    expect(cardBgRect).toBeDefined();

    // Scannable dark-on-light QR block at (876, 1538, 164, 164)
    const qrColors = getQrThemeColors(THEMES.editorial);
    const qrBgRect = mockCanvasCtx.fillRects.find(
      (r) => r.x === 876 && r.y === 1538 && r.w === 164 && r.h === 164,
    );
    expect(qrBgRect?.fillStyle).toBe(qrColors.bgColor);

    const qrModules = mockCanvasCtx.fillRects.filter(
      (r) =>
        r.fillStyle === qrColors.fgColor &&
        r.x >= 876 &&
        r.x + r.w <= 1040 &&
        r.y >= 1538 &&
        r.y + r.h <= 1702 &&
        r.w < 20,
    );
    expect(qrModules.length).toBeGreaterThan(100);
  });

  it('handles midnightWinRate === null (N/A / 0 GAMES, never null%), empty openings (Unclassified), cross-platform showdown, and long handle clamping', async () => {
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

    const baseStats = structuredClone(getSampleLegendById('hikaru')!.stats);
    const p1Stats: ChessWrappedStats = {
      ...structuredClone(baseStats),
      isLegend: false,
      dataSource: 'live',
      displayName: 'UltraLongGrandmasterUsernameThatShouldBeClampedSafely2026',
      chessComHandle: 'UltraLongGrandmasterUsernameThatShouldBeClampedSafely2026',
      lichessHandle: '',
      monogram: 'UL',
      midnightGames: 0,
      midnightWinRate: null,
      midnightStatus: 'no_midnight_games',
      openings: [],
    };
    const p2Stats: ChessWrappedStats = {
      ...structuredClone(baseStats),
      isLegend: false,
      dataSource: 'live',
      displayName: 'AnotherIncrediblyLongLichessHandleForTestingOverflowGuards',
      chessComHandle: '',
      lichessHandle: 'AnotherIncrediblyLongLichessHandleForTestingOverflowGuards',
      monogram: 'AL',
      midnightGames: 0,
      midnightWinRate: null,
      midnightStatus: 'no_midnight_games',
      openings: [],
    };

    const comparison = computeRivalryComparison({
      year: 2026,
      p1: { stats: p1Stats, opponents: [], source: 'cache' },
      p2: { stats: p2Stats, opponents: [], source: 'cache' },
    });

    const result = await exportRivalryPosterPng({
      comparison,
      themeId: 'midnight',
      ratio: '1:1',
      shareUrl: 'https://chesswrapped.com/?mode=rivalry',
    });

    expect(result.blob.type).toBe('image/png');
    const rendered = mockCanvasCtx.fillTexts.map((t) => t.text);
    const joined = rendered.join('\n');

    expect(joined).not.toContain('null%');
    expect(joined).toContain('N/A (0 GAMES)');
    expect(joined).not.toContain('0 GM');
    expect(rendered.filter((t) => t === 'Unclassified')).toHaveLength(2);
    expect(joined).toContain('CROSS-PLATFORM');
    expect(rendered).toContain('OFFICIAL RIVALRY VERDICT');
    expect(rendered).not.toContain('DEMO SNAPSHOT • ILLUSTRATIVE DATA');

    // Long display names must be clamped with ellipsis instead of overflowing
    expect(rendered.some((t) => t.endsWith('…') && t.startsWith('UltraLong'))).toBe(true);
    expect(rendered.some((t) => t.endsWith('…') && t.startsWith('AnotherIncredibly'))).toBe(true);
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

    const result = await exportRivalryPosterPng({
      comparison: makeLegendComparison(),
      themeId: 'felt',
      ratio: '1:1',
      shareUrl: 'https://chesswrapped.com/?mode=rivalry',
      fontTimeoutMs: 10,
    });

    expect(result.fontsReady).toBe(false);
    expect(result.fontsTimedOut).toBe(true);
    expect(result.blob.type).toBe('image/png');
  });
});

describe('Phase 4 M2: Rivalry URL Params & Solo Regression Check', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses mode=rivalry params, strips leading @, validates hasBothPlayers, and returns null for non-rivalry searches', () => {
    expect(parseRivalrySearchParams('')).toBeNull();
    expect(parseRivalrySearchParams('?cc=Hikaru&y=2026&theme=neon')).toBeNull();
    expect(parseRivalrySearchParams('?mode=solo&p1cc=Hikaru&p2cc=GothamChess')).toBeNull();

    const parsed = parseRivalrySearchParams(
      '?mode=rivalry&p1cc=%20@Hikaru%20&p1li=@@GMHikaru&p2cc=@GothamChess&y=2025&theme=editorial',
    );
    expect(parsed).toEqual({
      mode: 'rivalry',
      p1cc: 'Hikaru',
      p1li: 'GMHikaru',
      p2cc: 'GothamChess',
      p2li: '',
      year: 2025,
      theme: 'editorial',
      hasBothPlayers: true,
    });

    const missingP2 = parseRivalrySearchParams('?mode=rivalry&p1cc=@Hikaru&y=2030&theme=unknown');
    expect(missingP2).toEqual({
      mode: 'rivalry',
      p1cc: 'Hikaru',
      p1li: '',
      p2cc: '',
      p2li: '',
      year: getDefaultSeasonYear(),
      theme: 'neon',
      hasBothPlayers: false,
    });
  });

  it('builds and syncs Rivalry URL search params and shareable URLs identically to Solo normalization', () => {
    const qs = buildRivalrySearchParams({
      p1cc: ' @Hikaru ',
      p1li: '',
      p2cc: 'GothamChess',
      p2li: '@GothamLI',
      y: 2026,
      theme: 'felt',
    });
    expect(qs).toBe('?mode=rivalry&p1cc=Hikaru&p2cc=GothamChess&p2li=GothamLI&y=2026&theme=felt');

    const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    syncRivalryUrlSearchParams({
      p1cc: '@MagnusCarlsen',
      p2li: '@GMHikaru',
      y: 2025,
      theme: 'midnight',
    });
    expect(replaceSpy).toHaveBeenCalledWith(
      null,
      '',
      `${window.location.pathname}?mode=rivalry&p1cc=MagnusCarlsen&p2li=GMHikaru&y=2025&theme=midnight${window.location.hash}`,
    );

    const shareUrl = buildShareableRivalryUrl({
      p1cc: '@Hikaru',
      p2cc: '@GothamChess',
      y: 2026,
      theme: 'neon',
      origin: 'https://wrapped.example.com///',
      pathname: '//rivalry//share',
    });
    expect(shareUrl).toBe(
      'https://wrapped.example.com/rivalry/share?mode=rivalry&p1cc=Hikaru&p2cc=GothamChess&y=2026&theme=neon',
    );

    const fallbackOriginUrl = buildShareableRivalryUrl({
      p1li: 'DrNykterstein',
      p2li: 'GMHikaru',
      y: 2022,
      theme: 'invalid' as ThemeId,
      origin: 'null',
      pathname: '',
    });
    expect(fallbackOriginUrl).toBe(
      `${SITE_URL}/?mode=rivalry&p1li=DrNykterstein&p2li=GMHikaru&y=${getDefaultSeasonYear()}&theme=neon`,
    );
  });

  it('preserves Solo URL helpers unchanged and never emits mode=solo', () => {
    const soloQs = buildWrappedSearchParams({
      cc: '@Hikaru',
      li: '@GMHikaru',
      y: 2026,
      theme: 'editorial',
    });
    expect(soloQs).toBe('?cc=Hikaru&li=GMHikaru&y=2026&theme=editorial');
    expect(soloQs).not.toContain('mode=');

    expect(parseWrappedSearchParams(soloQs)).toEqual({
      cc: 'Hikaru',
      li: 'GMHikaru',
      y: 2026,
      theme: 'editorial',
      hasExplicitHandle: true,
    });

    const replaceSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    syncUrlSearchParams({
      cc: 'MagnusCarlsen',
      y: 2025,
      theme: 'felt',
    });
    expect(replaceSpy).toHaveBeenCalledWith(
      null,
      '',
      `${window.location.pathname}?cc=MagnusCarlsen&y=2025&theme=felt${window.location.hash}`,
    );

    expect(
      buildShareableWrappedUrl({
        cc: '@EricRosen',
        y: 2026,
        theme: 'neon',
        origin: 'https://chesswrapped.com',
        pathname: '/',
      }),
    ).toBe('https://chesswrapped.com/?cc=EricRosen&y=2026&theme=neon');
  });
});
