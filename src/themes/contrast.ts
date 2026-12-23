import type {
  ContrastPairResult,
  ThemeContrastReport,
  ThemeId,
  ThemeTokens,
} from '../types/index.js';
import { THEME_ORDER, THEMES } from './tokens.js';

function parseHexRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return [r, g, b];
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return [r, g, b];
  }
  throw new Error(`Invalid hex color: "${hex}"`);
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

/**
 * Computes WCAG 2.1 relative luminance in [0, 1] from a hex color.
 */
export function getRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex);
  const rl = linearizeChannel(r);
  const gl = linearizeChannel(g);
  const bl = linearizeChannel(b);
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

/**
 * Computes WCAG 2.1 contrast ratio in [1, 21] between two hex colors.
 */
export function getContrastRatio(hexA: string, hexB: string): number {
  const lumA = getRelativeLuminance(hexA);
  const lumB = getRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

function checkPair(
  pairName: string,
  fg: string,
  bg: string,
  requiredRatio: number,
): ContrastPairResult {
  const ratio = getContrastRatio(fg, bg);
  return {
    pairName,
    fg,
    bg,
    ratio,
    requiredRatio,
    passes: ratio >= requiredRatio,
  };
}

export function verifyThemeContrast(theme: ThemeTokens): ThemeContrastReport {
  const pairs: ContrastPairResult[] = [
    checkPair('text / bg', theme.text, theme.bg, 4.5),
    checkPair('text / surface', theme.text, theme.surface, 4.5),
    checkPair('muted / bg', theme.muted, theme.bg, 4.5),
    checkPair('muted / surface', theme.muted, theme.surface, 4.5),
    checkPair('limeText / limeBg', theme.limeText, theme.limeBg, 4.5),
    checkPair('redText / redBg', theme.redText, theme.redBg, 4.5),
    checkPair('lavText / lavBg', theme.lavText, theme.lavBg, 4.5),
    checkPair('amberText / amberBg', theme.amberText, theme.amberBg, 4.5),
    checkPair('cobaltText / cobaltBg', theme.cobaltText, theme.cobaltBg, 4.5),
    checkPair('bannerText / bannerBg', theme.bannerText, theme.bannerBg, 4.5),
    checkPair(
      'bannerLabelColor / bannerBg',
      theme.bannerLabelColor ?? theme.bannerText,
      theme.bannerBg,
      4.5,
    ),
    checkPair('outerBorder / bg', theme.outerBorder, theme.bg, 3.0),
  ];

  if (theme.accentTileBg && theme.accentTileText) {
    pairs.push(
      checkPair('accentTileText / accentTileBg', theme.accentTileText, theme.accentTileBg, 4.5),
    );
  }
  if (theme.accentTileBg) {
    pairs.push(checkPair('accentTileBg / bg', theme.accentTileBg, theme.bg, 3.0));
  }
  if (theme.pillBadgeBg && theme.pillBadgeText) {
    pairs.push(
      checkPair('pillBadgeText / pillBadgeBg', theme.pillBadgeText, theme.pillBadgeBg, 4.5),
    );
  }
  if (theme.qrFgColor && theme.qrBgColor) {
    pairs.push(checkPair('qrFgColor / qrBgColor', theme.qrFgColor, theme.qrBgColor, 4.5));
  }

  return {
    themeId: theme.id,
    passesAll: pairs.every((p) => p.passes),
    pairs,
  };
}

export function verifyAllThemesContrast(
  themes: Record<ThemeId, ThemeTokens> = THEMES,
): ThemeContrastReport[] {
  return THEME_ORDER.map((id) => verifyThemeContrast(themes[id]));
}
