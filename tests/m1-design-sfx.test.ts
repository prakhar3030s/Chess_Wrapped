import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getContrastRatio,
  getRelativeLuminance,
  verifyAllThemesContrast,
  verifyThemeContrast,
} from '../src/themes/contrast.js';
import { PALETTE, THEME_ORDER, THEMES } from '../src/themes/tokens.js';
import { ApiClientError } from '../src/types/index.js';
import { REQUIRED_FONT_FAMILIES, waitForFontsReady } from '../src/utils/fonts.js';
import { SoundEngine, sfx } from '../src/utils/sfx.js';
import {
  formatLocalDateStr,
  getLocalDateParts,
  getYearDateRangeMs,
  resolveTimeZone,
} from '../src/utils/timezone.js';

describe('M1 Design Tokens & WCAG AA Contrast', () => {
  it('defines all required palette anchors and 4 theme presets', () => {
    expect(PALETTE).toEqual({
      pitch: '#0A0A0A',
      limeclock: '#C8F92E',
      flagred: '#FF3B30',
      blitzamber: '#FFB020',
      ivory: '#F4F1EA',
      cobalt: '#3B49DF',
      lavender: '#C4B5FD',
    });
    expect(THEME_ORDER).toEqual([
      'hot-poster',
      'carbon-glass',
      'cobalt-lime',
      'neon',
      'emerald-poster',
      'midnight',
      'pop-bento',
      'editorial',
      'terminal-emerald',
      'felt',
    ]);
    expect(new Set(Object.keys(THEMES))).toEqual(new Set(THEME_ORDER));
  });

  it('computes WCAG 2.1 luminance and contrast ratios accurately', () => {
    expect(getRelativeLuminance('#000000')).toBeCloseTo(0, 5);
    expect(getRelativeLuminance('#FFFFFF')).toBeCloseTo(1, 5);
    expect(getContrastRatio('#000000', '#FFFFFF')).toBe(21);
    expect(getContrastRatio('#C8F92E', '#0A0A0A')).toBeGreaterThan(15);
    expect(() => getRelativeLuminance('not-a-hex')).toThrow();
  });

  it('passes WCAG AA contrast across all 10 themes (4.5:1 text, 3.0:1 outer frame)', () => {
    const reports = verifyAllThemesContrast();
    expect(reports).toHaveLength(10);

    for (const report of reports) {
      expect(report.passesAll).toBe(true);
      for (const pair of report.pairs) {
        expect(pair.passes, `${report.themeId} failed ${pair.pairName}: ${pair.ratio}`).toBe(true);
      }
    }

    expect(verifyThemeContrast(THEMES.neon).passesAll).toBe(true);
    expect(verifyThemeContrast(THEMES.editorial).passesAll).toBe(true);
    expect(verifyThemeContrast(THEMES.felt).passesAll).toBe(true);
    expect(verifyThemeContrast(THEMES.midnight).passesAll).toBe(true);
  });

  it('exposes structured ApiClientError metadata', () => {
    const err = new ApiClientError('NOT_FOUND', 'Player missing', {
      status: 404,
      platform: 'chesscom',
    });
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('ApiClientError');
    expect(err.code).toBe('NOT_FOUND');
    expect(err.status).toBe(404);
    expect(err.platform).toBe('chesscom');
  });
});

describe('M1 Web Audio SFX Engine', () => {
  const originalAudioContext = window.AudioContext;
  const originalWebkitAudioContext = (
    window as unknown as { webkitAudioContext?: typeof AudioContext }
  ).webkitAudioContext;

  beforeEach(() => {
    sfx.setEnabled(false);
    sfx.dispose();
  });

  afterEach(() => {
    window.AudioContext = originalAudioContext;
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext =
      originalWebkitAudioContext;
    vi.restoreAllMocks();
  });

  it('is muted by default and returns false without instantiating AudioContext when muted', () => {
    const ctorSpy = vi.fn();
    window.AudioContext = ctorSpy as unknown as typeof AudioContext;

    const engine = new SoundEngine();
    expect(engine.isEnabled()).toBe(false);
    expect(sfx.isEnabled()).toBe(false);

    expect(engine.playPieceSnap()).toBe(false);
    expect(engine.playClockTick()).toBe(false);
    expect(engine.playLowTimeWarning()).toBe(false);
    expect(engine.playRevealCadence()).toBe(false);
    expect(engine.playWinChime()).toBe(false);
    expect(engine.playLossThud()).toBe(false);
    expect(ctorSpy).not.toHaveBeenCalled();
  });

  it('fails safely in headless environments lacking AudioContext', () => {
    (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext = undefined;
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext =
      undefined;

    const engine = new SoundEngine();
    expect(engine.toggle()).toBe(true);
    expect(() => engine.playPieceSnap()).not.toThrow();
    expect(engine.playPieceSnap()).toBe(false);
    expect(engine.playClockTick()).toBe(false);
    expect(engine.playLowTimeWarning()).toBe(false);
    expect(engine.playRevealCadence()).toBe(false);
    expect(engine.playWinChime()).toBe(false);
    expect(engine.playLossThud()).toBe(false);
    expect(() => engine.dispose()).not.toThrow();
  });

  it('synthesizes all cues and disposes cleanly with mocked AudioContext', () => {
    const oscillators: Array<{
      type: OscillatorType;
      frequency: {
        setValueAtTime: ReturnType<typeof vi.fn>;
        exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
      };
      connect: ReturnType<typeof vi.fn>;
      start: ReturnType<typeof vi.fn>;
      stop: ReturnType<typeof vi.fn>;
    }> = [];

    const closeMock = vi.fn().mockResolvedValue(undefined);
    const resumeMock = vi.fn().mockResolvedValue(undefined);

    class MockAudioContext {
      public state: AudioContextState = 'suspended';
      public currentTime = 1.5;
      public sampleRate = 44100;
      public destination = {};
      public resume = resumeMock;
      public close = closeMock;

      public createOscillator() {
        const osc = {
          type: 'sine' as OscillatorType,
          frequency: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
        oscillators.push(osc);
        return osc;
      }

      public createGain() {
        return {
          gain: {
            setValueAtTime: vi.fn(),
            exponentialRampToValueAtTime: vi.fn(),
          },
          connect: vi.fn(),
        };
      }

      public createBuffer(_channels: number, length: number) {
        const data = new Float32Array(length);
        return {
          getChannelData: () => data,
        };
      }

      public createBufferSource() {
        return {
          buffer: null,
          connect: vi.fn(),
          start: vi.fn(),
        };
      }

      public createBiquadFilter() {
        return {
          type: 'lowpass' as BiquadFilterType,
          frequency: { value: 0 },
          connect: vi.fn(),
        };
      }
    }

    (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext = undefined;
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext =
      MockAudioContext as unknown as typeof AudioContext;

    const engine = new SoundEngine();
    engine.setEnabled(true);
    expect(engine.isEnabled()).toBe(true);

    expect(engine.playPieceSnap()).toBe(true);
    expect(resumeMock).toHaveBeenCalledTimes(1);
    expect(engine.playClockTick()).toBe(true);
    expect(engine.playLowTimeWarning()).toBe(true);
    expect(engine.playRevealCadence()).toBe(true);
    expect(engine.playWinChime()).toBe(true);
    expect(engine.playLossThud()).toBe(true);

    // 1 (snap) + 1 (tick) + 2 (low time) + 4 (reveal cadence) + 2 (win) + 1 (loss) = 11 oscillators
    expect(oscillators).toHaveLength(11);
    expect(oscillators[0].type).toBe('triangle');
    expect(oscillators[1].type).toBe('square');

    engine.dispose();
    expect(closeMock).toHaveBeenCalledTimes(1);
  });
});

describe('M1 Font Readiness Helper', () => {
  const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');

  afterEach(() => {
    if (originalFonts) {
      Object.defineProperty(document, 'fonts', originalFonts);
    } else {
      Reflect.deleteProperty(document, 'fonts');
    }
    vi.useRealTimers();
  });

  it('lists all 4 required typography families', () => {
    expect(REQUIRED_FONT_FAMILIES).toEqual([
      'Syne',
      'Space Grotesk',
      'JetBrains Mono',
      'Instrument Serif',
    ]);
  });

  it('returns ready=true cleanly when document.fonts is missing', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: undefined,
    });

    const result = await waitForFontsReady(50);
    expect(result).toEqual({
      ready: true,
      loadedFamilies: [],
      timedOut: false,
    });
  });

  it('collects loaded font families when document.fonts.ready resolves', async () => {
    const entries = [
      { family: '"Syne"', status: 'loaded' },
      { family: 'Space Grotesk', status: 'loaded' },
      { family: 'JetBrains Mono', status: 'loaded' },
      { family: 'Instrument Serif', status: 'unloaded' },
    ];

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.resolve(),
        forEach: (cb: (face: { family: string; status: string }) => void) => entries.forEach(cb),
      },
    });

    const result = await waitForFontsReady(200);
    expect(result.ready).toBe(true);
    expect(result.timedOut).toBe(false);
    expect(result.loadedFamilies).toEqual(['Syne', 'Space Grotesk', 'JetBrains Mono']);
  });

  it('times out gracefully when document.fonts.ready never settles', async () => {
    vi.useFakeTimers();

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: new Promise(() => {}),
        forEach: () => {},
      },
    });

    const pending = waitForFontsReady(150);
    await vi.advanceTimersByTimeAsync(160);
    const result = await pending;

    expect(result).toEqual({
      ready: false,
      loadedFamilies: [],
      timedOut: true,
    });
  });

  it('handles rejected document.fonts.ready without throwing', async () => {
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        ready: Promise.reject(new Error('Font load failure')),
        forEach: () => {},
      },
    });

    const result = await waitForFontsReady(150);
    expect(result).toEqual({
      ready: false,
      loadedFamilies: [],
      timedOut: false,
    });
  });
});

describe('M1 Timezone Utilities', () => {
  it('resolves valid timezones and falls back cleanly on invalid input', () => {
    expect(resolveTimeZone('UTC')).toBe('UTC');
    expect(resolveTimeZone('America/New_York')).toBe('America/New_York');
    expect(resolveTimeZone('Asia/Kolkata')).toBe('Asia/Kolkata');

    const fallback = resolveTimeZone('Invalid/No_Such_Zone');
    expect(typeof fallback).toBe('string');
    expect(fallback.length).toBeGreaterThan(0);
  });

  it('handles midnight rollover across UTC, America/New_York, and Asia/Kolkata', () => {
    // 2026-01-01 02:30:00 UTC
    const jan1Utc0230 = Date.UTC(2026, 0, 1, 2, 30, 0);

    expect(getLocalDateParts(jan1Utc0230, 'UTC')).toEqual({
      year: 2026,
      month: 1,
      day: 1,
      hour: 2,
      minute: 30,
      dow: 4, // Thursday
    });

    // EST is UTC-5 -> 2025-12-31 21:30
    expect(getLocalDateParts(jan1Utc0230, 'America/New_York')).toEqual({
      year: 2025,
      month: 12,
      day: 31,
      hour: 21,
      minute: 30,
      dow: 3, // Wednesday
    });

    // IST is UTC+5:30 -> 2026-01-01 08:00
    expect(getLocalDateParts(jan1Utc0230, 'Asia/Kolkata')).toEqual({
      year: 2026,
      month: 1,
      day: 1,
      hour: 8,
      minute: 0,
      dow: 4,
    });

    // 2025-12-31 19:00:00 UTC -> 2026-01-01 00:30 IST (midnight rollover forward)
    const dec31Utc1900 = Date.UTC(2025, 11, 31, 19, 0, 0);
    expect(getLocalDateParts(dec31Utc1900, 'Asia/Kolkata')).toEqual({
      year: 2026,
      month: 1,
      day: 1,
      hour: 0,
      minute: 30,
      dow: 4,
    });
  });

  it('handles leap-year Feb 29 and midnight hour=0 normalization', () => {
    // 2024-02-29 00:05:00 UTC
    const feb29Utc0005 = Date.UTC(2024, 1, 29, 0, 5, 0);
    expect(getLocalDateParts(feb29Utc0005, 'UTC')).toEqual({
      year: 2024,
      month: 2,
      day: 29,
      hour: 0,
      minute: 5,
      dow: 4,
    });

    // In New York (UTC-5) it is still Feb 28 19:05
    expect(getLocalDateParts(feb29Utc0005, 'America/New_York')).toEqual({
      year: 2024,
      month: 2,
      day: 28,
      hour: 19,
      minute: 5,
      dow: 3,
    });

    // 2024-02-29 19:15:00 UTC -> 2024-03-01 00:45 IST
    const feb29Utc1915 = Date.UTC(2024, 1, 29, 19, 15, 0);
    expect(getLocalDateParts(feb29Utc1915, 'Asia/Kolkata')).toEqual({
      year: 2024,
      month: 3,
      day: 1,
      hour: 0,
      minute: 45,
      dow: 5,
    });

    // Non-leap 2026: 2026-02-28 19:15:00 UTC -> 2026-03-01 00:45 IST
    const feb28Utc1915 = Date.UTC(2026, 1, 28, 19, 15, 0);
    expect(getLocalDateParts(feb28Utc1915, 'Asia/Kolkata')).toEqual({
      year: 2026,
      month: 3,
      day: 1,
      hour: 0,
      minute: 45,
      dow: 0,
    });
  });

  it('formats local date strings cleanly in target timezones', () => {
    // 2026-10-18 05:52:00 UTC = 2026-10-18 01:52 AM EDT (America/New_York)
    const ts = Date.UTC(2026, 9, 18, 5, 52, 0);
    expect(formatLocalDateStr(ts, 'UTC')).toBe('Oct 18 • 5:52 AM');
    expect(formatLocalDateStr(ts, 'America/New_York')).toBe('Oct 18 • 1:52 AM');
    expect(formatLocalDateStr(ts, 'Asia/Kolkata')).toBe('Oct 18 • 11:22 AM');
  });

  it('computes exact year epoch ms boundaries across UTC, America/New_York, and Asia/Kolkata', () => {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Kolkata']) {
      for (const year of [2024, 2026]) {
        const { startMs, endMs } = getYearDateRangeMs(year, tz);
        expect(startMs).toBeLessThan(endMs);

        const startParts = getLocalDateParts(startMs, tz);
        expect(startParts.year).toBe(year);
        expect(startParts.month).toBe(1);
        expect(startParts.day).toBe(1);
        expect(startParts.hour).toBe(0);
        expect(startParts.minute).toBe(0);

        const beforeStart = getLocalDateParts(startMs - 1, tz);
        expect(beforeStart.year).toBe(year - 1);
        expect(beforeStart.month).toBe(12);
        expect(beforeStart.day).toBe(31);
        expect(beforeStart.hour).toBe(23);
        expect(beforeStart.minute).toBe(59);

        const endParts = getLocalDateParts(endMs, tz);
        expect(endParts.year).toBe(year);
        expect(endParts.month).toBe(12);
        expect(endParts.day).toBe(31);
        expect(endParts.hour).toBe(23);
        expect(endParts.minute).toBe(59);

        const afterEnd = getLocalDateParts(endMs + 1, tz);
        expect(afterEnd.year).toBe(year + 1);
        expect(afterEnd.month).toBe(1);
        expect(afterEnd.day).toBe(1);
        expect(afterEnd.hour).toBe(0);
        expect(afterEnd.minute).toBe(0);
      }
    }
  });
});
