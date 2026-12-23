import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';
import type { ReactNode } from 'react';
import satori, { type Font } from 'satori';
import { getDefaultSeasonYear } from '../config/season.js';
import { SITE_DISPLAY_HOST } from '../config/site.js';
import { THEMES } from '../themes/tokens.js';
import type { ChessWrappedStats, ThemeId, ThemeTokens } from '../types/index.js';
import {
  formatCompactMoves,
  formatEloDeltaPill,
  formatHandlesText,
  formatPeakBadgeText,
  getBannerLabelColor,
} from '../utils/bentoCopy.js';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
export const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export interface OgCardOptions {
  stats?: ChessWrappedStats | null;
  themeId?: ThemeId;
  year?: number;
}

export interface OgCardModel {
  mode: 'default' | 'player';
  year: number;
  themeId: ThemeId;
  theme: ThemeTokens;
  bannerLabelColor: string;
  displayName?: string;
  handles?: string;
  peakBadge?: string;
  eloDelta?: string;
  archetypeName?: string;
  topOpening?: string;
  movesCompact?: string;
  monogram?: string;
  tiltSummary?: string;
  totalGamesFormatted?: string;
  pawnKm?: number;
  winRateFormatted?: string;
  timeZone?: string;
}

interface SatoriVNode {
  type: 'div' | 'span';
  props: {
    style?: Record<string, string | number>;
    children?: SatoriChild | SatoriChild[];
  };
}

type SatoriChild = SatoriVNode | string | number | null | undefined;

interface BundledFontSpec {
  name: string;
  weight: 400 | 500 | 700 | 800;
  style: 'normal' | 'italic';
  pkgRelativePath: string;
}

const BUNDLED_FONT_SPECS: readonly BundledFontSpec[] = [
  {
    name: 'Syne',
    weight: 700,
    style: 'normal',
    pkgRelativePath: '@fontsource/syne/files/syne-latin-700-normal.woff',
  },
  {
    name: 'Syne',
    weight: 800,
    style: 'normal',
    pkgRelativePath: '@fontsource/syne/files/syne-latin-800-normal.woff',
  },
  {
    name: 'Space Grotesk',
    weight: 500,
    style: 'normal',
    pkgRelativePath: '@fontsource/space-grotesk/files/space-grotesk-latin-500-normal.woff',
  },
  {
    name: 'Space Grotesk',
    weight: 700,
    style: 'normal',
    pkgRelativePath: '@fontsource/space-grotesk/files/space-grotesk-latin-700-normal.woff',
  },
  {
    name: 'JetBrains Mono',
    weight: 500,
    style: 'normal',
    pkgRelativePath: '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff',
  },
  {
    name: 'JetBrains Mono',
    weight: 700,
    style: 'normal',
    pkgRelativePath: '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-700-normal.woff',
  },
  {
    name: 'Instrument Serif',
    weight: 400,
    style: 'normal',
    pkgRelativePath: '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff',
  },
  {
    name: 'Instrument Serif',
    weight: 400,
    style: 'italic',
    pkgRelativePath: '@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff',
  },
];

let cachedFonts: Font[] | null = null;
let cachedFallbackPng: Uint8Array | null = null;

function resolveBundledFontPath(pkgRelativePath: string): string {
  const cwdPath = path.resolve(process.cwd(), 'node_modules', pkgRelativePath);
  if (fs.existsSync(cwdPath)) {
    return cwdPath;
  }
  const req = createRequire(import.meta.url);
  return req.resolve(pkgRelativePath);
}

export function loadBundledOgFonts(): Font[] {
  if (cachedFonts) {
    return cachedFonts;
  }
  const fonts: Font[] = BUNDLED_FONT_SPECS.map((spec) => {
    const filePath = resolveBundledFontPath(spec.pkgRelativePath);
    const data = fs.readFileSync(filePath);
    return {
      name: spec.name,
      data,
      weight: spec.weight,
      style: spec.style,
    };
  });
  cachedFonts = fonts;
  return fonts;
}

export function isValidPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 24) return false;
  for (let i = 0; i < PNG_MAGIC_BYTES.length; i++) {
    if (bytes[i] !== PNG_MAGIC_BYTES[i]) return false;
  }
  return true;
}

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crcInput = chunk.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput), false);
  return chunk;
}

function buildEmergencyFallbackPng(width = OG_WIDTH, height = OG_HEIGHT): Uint8Array {
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  // Solid #0A0A0A scanlines (filter byte 0 + RGB per pixel)
  const stride = 1 + width * 3;
  const raw = new Uint8Array(stride * height);
  raw.fill(0x0a);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
  }
  const compressed = zlib.deflateSync(raw);

  const chunks = [
    Uint8Array.from(PNG_MAGIC_BYTES),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', new Uint8Array(compressed)),
    makePngChunk('IEND', new Uint8Array(0)),
  ];

  const totalLen = chunks.reduce((acc, c) => acc + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function loadStaticFallbackPng(): Uint8Array {
  if (cachedFallbackPng) {
    return new Uint8Array(cachedFallbackPng);
  }
  try {
    const staticPath = path.resolve(process.cwd(), 'public', 'og-default.png');
    if (fs.existsSync(staticPath)) {
      const fileBytes = new Uint8Array(fs.readFileSync(staticPath));
      if (isValidPngBytes(fileBytes)) {
        cachedFallbackPng = fileBytes;
        return new Uint8Array(fileBytes);
      }
    }
  } catch {
    // Fall through to deterministic pure-Node fallback PNG
  }
  const emergency = buildEmergencyFallbackPng(OG_WIDTH, OG_HEIGHT);
  cachedFallbackPng = emergency;
  return new Uint8Array(emergency);
}

export function escapeXml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function clampLabel(text: string, maxChars: number): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function buildOgCardModel(options: OgCardOptions = {}): OgCardModel {
  const themeId: ThemeId = options.themeId && options.themeId in THEMES ? options.themeId : 'neon';
  const theme = THEMES[themeId];
  const stats = options.stats ?? null;
  const year = stats?.year ?? options.year ?? getDefaultSeasonYear();
  const bannerLabelColor = getBannerLabelColor(theme);

  if (!stats) {
    return {
      mode: 'default',
      year,
      themeId,
      theme,
      bannerLabelColor,
    };
  }

  return {
    mode: 'player',
    year,
    themeId,
    theme,
    bannerLabelColor,
    displayName: clampLabel(stats.displayName.toUpperCase(), 24),
    handles: clampLabel(formatHandlesText(stats), 42),
    peakBadge: clampLabel(formatPeakBadgeText(stats), 24),
    eloDelta: formatEloDeltaPill(stats),
    archetypeName: clampLabel(stats.archetype.name, 26),
    topOpening: clampLabel(stats.openings[0]?.name ?? 'Unclassified', 26),
    movesCompact: formatCompactMoves(stats.totalMoves),
    monogram: clampLabel(stats.monogram || 'CW', 3),
    tiltSummary:
      stats.worstTilt.losses >= 2
        ? `WORST TILT: ${stats.worstTilt.losses}L IN ${stats.worstTilt.minutes}M`
        : 'TILT: 0 SPIRALS',
    totalGamesFormatted: stats.totalGames.toLocaleString('en-US'),
    pawnKm: stats.pawnKm,
    winRateFormatted: `${stats.winRate}%`,
    timeZone: stats.timeZone,
  };
}

export function renderOgCardSvg(options: OgCardOptions = {}): string {
  const model = buildOgCardModel(options);
  const { theme, year, bannerLabelColor } = model;

  if (model.mode === 'default') {
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" role="img" aria-label="Chess Wrapped ${year}">`,
      `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${theme.bg}" />`,
      `<rect x="28" y="28" width="1144" height="574" fill="${theme.surface}" stroke="${theme.outerBorder}" stroke-width="6" />`,
      `<rect x="64" y="68" width="260" height="44" fill="${theme.limeBg}" stroke="${theme.border}" stroke-width="2" />`,
      `<text x="82" y="97" fill="${theme.limeText}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="2">CHESS WRAPPED // ${year}</text>`,
      `<text x="64" y="255" fill="${theme.text}" font-family="Syne, sans-serif" font-size="96" font-weight="800">YOUR ${year} IN</text>`,
      `<text x="64" y="362" fill="${theme.bannerText}" font-family="Syne, sans-serif" font-size="96" font-weight="800">64 SQUARES.</text>`,
      `<text x="64" y="452" fill="${theme.muted}" font-family="Space Grotesk, sans-serif" font-size="28" font-weight="500">Chess.com + Lichess unified • Zero login • 2 AM tilt forensics</text>`,
      `<text x="64" y="544" fill="${theme.text}" font-family="JetBrains Mono, monospace" font-size="22" font-weight="700" letter-spacing="2">${SITE_DISPLAY_HOST}</text>`,
      `</svg>`,
    ].join('\n');
  }

  const displayName = escapeXml(model.displayName ?? 'PLAYER');
  const handles = escapeXml(model.handles ?? '@player');
  const peakBadge = escapeXml(model.peakBadge ?? 'UNRATED');
  const eloDelta = escapeXml(model.eloDelta ?? '0 ELO');
  const archetypeName = escapeXml(model.archetypeName ?? 'Chess Tactician');
  const topOpening = escapeXml(model.topOpening ?? 'Unclassified');
  const movesCompact = escapeXml(model.movesCompact ?? '0');
  const monogram = escapeXml(model.monogram ?? 'CW');
  const tiltSummary = escapeXml(model.tiltSummary ?? 'TILT: 0 SPIRALS');
  const totalGames = escapeXml(model.totalGamesFormatted ?? '0');
  const winRate = escapeXml(model.winRateFormatted ?? '0%');
  const timeZone = escapeXml(model.timeZone ?? 'UTC');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}" role="img" aria-label="${displayName} Chess Wrapped ${year}">`,
    `<rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="${theme.bg}" />`,
    `<rect x="28" y="28" width="1144" height="574" fill="${theme.bg}" stroke="${theme.outerBorder}" stroke-width="6" />`,
    `<rect x="64" y="64" width="76" height="76" fill="${theme.limeBg}" stroke="${theme.outerBorder}" stroke-width="3" />`,
    `<text x="102" y="112" text-anchor="middle" fill="${theme.limeText}" font-family="Syne, sans-serif" font-size="30" font-weight="800">${monogram}</text>`,
    `<text x="162" y="98" fill="${theme.text}" font-family="Syne, sans-serif" font-size="38" font-weight="800">${displayName}</text>`,
    `<text x="162" y="132" fill="${theme.muted}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="500">${handles}</text>`,
    `<rect x="850" y="76" width="286" height="48" fill="${theme.surface}" stroke="${theme.border}" stroke-width="2" />`,
    `<text x="993" y="108" text-anchor="middle" fill="${theme.text}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700">${peakBadge}</text>`,
    `<rect x="64" y="172" width="340" height="176" fill="${theme.limeBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="90" y="208" fill="${theme.limeText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700" letter-spacing="1.5">GAMES PLAYED</text>`,
    `<text x="90" y="286" fill="${theme.limeText}" font-family="Syne, sans-serif" font-size="72" font-weight="800">${totalGames}</text>`,
    `<text x="90" y="324" fill="${theme.limeText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${escapeXml(`${movesCompact} MOVES • ${model.pawnKm ?? 0} KM`)}</text>`,
    `<rect x="430" y="172" width="340" height="176" fill="${theme.redBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="456" y="208" fill="${theme.redText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700" letter-spacing="1.5">WIN / TILT RATE</text>`,
    `<text x="456" y="286" fill="${theme.redText}" font-family="Syne, sans-serif" font-size="72" font-weight="800">${winRate}</text>`,
    `<text x="456" y="324" fill="${theme.redText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${tiltSummary}</text>`,
    `<rect x="796" y="172" width="340" height="176" fill="${theme.cobaltBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="822" y="208" fill="${theme.cobaltText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700" letter-spacing="1.5">RATING DELTA / #1</text>`,
    `<text x="822" y="280" fill="${theme.cobaltText}" font-family="Syne, sans-serif" font-size="56" font-weight="800">${eloDelta}</text>`,
    `<text x="822" y="324" fill="${theme.cobaltText}" font-family="JetBrains Mono, monospace" font-size="16" font-weight="700">${topOpening}</text>`,
    `<rect x="64" y="378" width="1072" height="122" fill="${theme.bannerBg}" stroke="${theme.border}" stroke-width="3" />`,
    `<text x="96" y="447" fill="${bannerLabelColor}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="3">CHESS CLASS // ${year}</text>`,
    `<text x="1104" y="458" text-anchor="end" fill="${theme.bannerText}" font-family="Instrument Serif, Georgia, serif" font-style="italic" font-size="68">${archetypeName}</text>`,
    `<text x="64" y="556" fill="${theme.muted}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="700" letter-spacing="2">${SITE_DISPLAY_HOST} // ${year}</text>`,
    `<text x="1136" y="556" text-anchor="end" fill="${theme.muted}" font-family="JetBrains Mono, monospace" font-size="18" font-weight="500">${timeZone}</text>`,
    `</svg>`,
  ].join('\n');
}

function el(
  type: 'div' | 'span',
  style: Record<string, string | number>,
  children?: SatoriChild | SatoriChild[],
): SatoriVNode {
  return {
    type,
    props: {
      style,
      children,
    },
  };
}

export function buildOgCardSatoriElement(options: OgCardOptions = {}): SatoriVNode {
  const model = buildOgCardModel(options);
  const { theme, year, bannerLabelColor } = model;

  if (model.mode === 'default') {
    return el(
      'div',
      {
        display: 'flex',
        boxSizing: 'border-box',
        width: OG_WIDTH,
        height: OG_HEIGHT,
        backgroundColor: theme.bg,
        padding: 28,
      },
      el(
        'div',
        {
          display: 'flex',
          boxSizing: 'border-box',
          flexDirection: 'column',
          justifyContent: 'space-between',
          width: OG_WIDTH - 56,
          height: OG_HEIGHT - 56,
          backgroundColor: theme.surface,
          border: `6px solid ${theme.outerBorder}`,
          padding: '40px 48px',
        },
        [
          el(
            'div',
            {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              alignSelf: 'stretch',
            },
            [
              el(
                'div',
                {
                  display: 'flex',
                  alignItems: 'center',
                  backgroundColor: theme.limeBg,
                  border: `2px solid ${theme.border}`,
                  padding: '10px 18px',
                  color: theme.limeText,
                  fontFamily: 'JetBrains Mono',
                  fontWeight: 700,
                  fontSize: 20,
                  letterSpacing: 2,
                },
                `CHESS WRAPPED // ${year}`,
              ),
              el(
                'div',
                {
                  display: 'flex',
                  color: theme.muted,
                  fontFamily: 'JetBrains Mono',
                  fontWeight: 700,
                  fontSize: 18,
                  letterSpacing: 1.5,
                },
                'CHESS.COM + LICHESS',
              ),
            ],
          ),
          el(
            'div',
            {
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
            },
            [
              el(
                'div',
                {
                  display: 'flex',
                  color: theme.text,
                  fontFamily: 'Syne',
                  fontWeight: 800,
                  fontSize: 84,
                  lineHeight: 1.02,
                  letterSpacing: -2,
                },
                `YOUR ${year} IN`,
              ),
              el(
                'div',
                {
                  display: 'flex',
                  color: theme.bannerText,
                  fontFamily: 'Syne',
                  fontWeight: 800,
                  fontSize: 84,
                  lineHeight: 1.02,
                  letterSpacing: -2,
                },
                '64 SQUARES.',
              ),
              el(
                'div',
                {
                  display: 'flex',
                  marginTop: 18,
                  color: theme.muted,
                  fontFamily: 'Space Grotesk',
                  fontWeight: 500,
                  fontSize: 28,
                },
                'Unified Chess.com + Lichess stats • Zero login • 2 AM tilt forensics',
              ),
            ],
          ),
          el(
            'div',
            {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTop: `2px solid ${theme.border}`,
              paddingTop: 22,
            },
            [
              el(
                'div',
                {
                  display: 'flex',
                  color: theme.text,
                  fontFamily: 'JetBrains Mono',
                  fontWeight: 700,
                  fontSize: 22,
                  letterSpacing: 2,
                },
                SITE_DISPLAY_HOST,
              ),
              el(
                'div',
                {
                  display: 'flex',
                  color: theme.bannerText,
                  fontFamily: 'Instrument Serif',
                  fontStyle: 'italic',
                  fontWeight: 400,
                  fontSize: 34,
                },
                '7-Slide Story + Shareable Bento',
              ),
            ],
          ),
        ],
      ),
    );
  }

  return el(
    'div',
    {
      display: 'flex',
      boxSizing: 'border-box',
      width: OG_WIDTH,
      height: OG_HEIGHT,
      backgroundColor: theme.bg,
      padding: 28,
    },
    el(
      'div',
      {
        display: 'flex',
        boxSizing: 'border-box',
        flexDirection: 'column',
        justifyContent: 'space-between',
        width: OG_WIDTH - 56,
        height: OG_HEIGHT - 56,
        backgroundColor: theme.bg,
        border: `6px solid ${theme.outerBorder}`,
        padding: '32px 34px',
      },
      [
        // Header row
        el(
          'div',
          {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            alignSelf: 'stretch',
          },
          [
            el(
              'div',
              {
                display: 'flex',
                alignItems: 'center',
                gap: 20,
              },
              [
                el(
                  'div',
                  {
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 76,
                    height: 76,
                    backgroundColor: theme.limeBg,
                    border: `3px solid ${theme.outerBorder}`,
                    color: theme.limeText,
                    fontFamily: 'Syne',
                    fontWeight: 800,
                    fontSize: 30,
                  },
                  model.monogram ?? 'CW',
                ),
                el(
                  'div',
                  {
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  },
                  [
                    el(
                      'div',
                      {
                        display: 'flex',
                        color: theme.text,
                        fontFamily: 'Syne',
                        fontWeight: 800,
                        fontSize: 38,
                        lineHeight: 1.05,
                      },
                      model.displayName ?? 'PLAYER',
                    ),
                    el(
                      'div',
                      {
                        display: 'flex',
                        color: theme.muted,
                        fontFamily: 'JetBrains Mono',
                        fontWeight: 500,
                        fontSize: 19,
                      },
                      model.handles ?? '@player',
                    ),
                  ],
                ),
              ],
            ),
            el(
              'div',
              {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: theme.surface,
                border: `2px solid ${theme.border}`,
                padding: '12px 20px',
                color: theme.text,
                fontFamily: 'JetBrains Mono',
                fontWeight: 700,
                fontSize: 19,
              },
              model.peakBadge ?? 'UNRATED',
            ),
          ],
        ),
        // 3 Stat Tiles
        el(
          'div',
          {
            display: 'flex',
            alignSelf: 'stretch',
            gap: 22,
          },
          [
            el(
              'div',
              {
                display: 'flex',
                boxSizing: 'border-box',
                width: 340,
                flexDirection: 'column',
                justifyContent: 'space-between',
                height: 176,
                backgroundColor: theme.limeBg,
                border: `3px solid ${theme.border}`,
                padding: '18px 22px',
              },
              [
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.limeText,
                    fontFamily: 'JetBrains Mono',
                    fontWeight: 700,
                    fontSize: 15,
                    letterSpacing: 1.5,
                  },
                  'GAMES PLAYED',
                ),
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.limeText,
                    fontFamily: 'Syne',
                    fontWeight: 800,
                    fontSize: 52,
                    lineHeight: 1,
                  },
                  model.totalGamesFormatted ?? '0',
                ),
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.limeText,
                    fontFamily: 'JetBrains Mono',
                    fontWeight: 700,
                    fontSize: 15,
                  },
                  `${model.movesCompact ?? '0'} MOVES • ${model.pawnKm ?? 0} KM`,
                ),
              ],
            ),
            el(
              'div',
              {
                display: 'flex',
                boxSizing: 'border-box',
                width: 340,
                flexDirection: 'column',
                justifyContent: 'space-between',
                height: 176,
                backgroundColor: theme.redBg,
                border: `3px solid ${theme.border}`,
                padding: '18px 22px',
              },
              [
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.redText,
                    fontFamily: 'JetBrains Mono',
                    fontWeight: 700,
                    fontSize: 15,
                    letterSpacing: 1.5,
                  },
                  'WIN / TILT RATE',
                ),
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.redText,
                    fontFamily: 'Syne',
                    fontWeight: 800,
                    fontSize: 52,
                    lineHeight: 1,
                  },
                  model.winRateFormatted ?? '0%',
                ),
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.redText,
                    fontFamily: 'JetBrains Mono',
                    fontWeight: 700,
                    fontSize: 15,
                  },
                  model.tiltSummary ?? 'TILT: 0 SPIRALS',
                ),
              ],
            ),
            el(
              'div',
              {
                display: 'flex',
                boxSizing: 'border-box',
                width: 340,
                flexDirection: 'column',
                justifyContent: 'space-between',
                height: 176,
                backgroundColor: theme.cobaltBg,
                border: `3px solid ${theme.border}`,
                padding: '18px 22px',
              },
              [
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.cobaltText,
                    fontFamily: 'JetBrains Mono',
                    fontWeight: 700,
                    fontSize: 15,
                    letterSpacing: 1.5,
                  },
                  'RATING DELTA / #1',
                ),
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.cobaltText,
                    fontFamily: 'Syne',
                    fontWeight: 800,
                    fontSize: 40,
                    lineHeight: 1,
                    whiteSpace: 'nowrap',
                  },
                  model.eloDelta ?? '0 ELO',
                ),
                el(
                  'div',
                  {
                    display: 'flex',
                    color: theme.cobaltText,
                    fontFamily: 'JetBrains Mono',
                    fontWeight: 700,
                    fontSize: 15,
                  },
                  model.topOpening ?? 'Unclassified',
                ),
              ],
            ),
          ],
        ),
        // Editorial Banner
        el(
          'div',
          {
            display: 'flex',
            boxSizing: 'border-box',
            alignItems: 'center',
            justifyContent: 'space-between',
            alignSelf: 'stretch',
            height: 120,
            backgroundColor: theme.bannerBg,
            border: `3px solid ${theme.border}`,
            padding: '0 28px',
          },
          [
            el(
              'div',
              {
                display: 'flex',
                color: bannerLabelColor,
                fontFamily: 'JetBrains Mono',
                fontWeight: 700,
                fontSize: 19,
                letterSpacing: 2.5,
              },
              `CHESS CLASS // ${year}`,
            ),
            el(
              'div',
              {
                display: 'flex',
                color: theme.bannerText,
                fontFamily: 'Instrument Serif',
                fontStyle: 'italic',
                fontWeight: 400,
                fontSize: 60,
                lineHeight: 1,
              },
              model.archetypeName ?? 'Chess Tactician',
            ),
          ],
        ),
        // Footer
        el(
          'div',
          {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            alignSelf: 'stretch',
          },
          [
            el(
              'div',
              {
                display: 'flex',
                color: theme.muted,
                fontFamily: 'JetBrains Mono',
                fontWeight: 700,
                fontSize: 18,
                letterSpacing: 2,
              },
              `${SITE_DISPLAY_HOST} // ${year}`,
            ),
            el(
              'div',
              {
                display: 'flex',
                color: theme.muted,
                fontFamily: 'JetBrains Mono',
                fontWeight: 500,
                fontSize: 17,
              },
              model.timeZone ?? 'UTC',
            ),
          ],
        ),
      ],
    ),
  );
}

export async function renderOgCardPngWithMeta(
  options: OgCardOptions = {},
): Promise<{ bytes: Uint8Array<ArrayBuffer>; fallback: boolean }> {
  try {
    const fonts = loadBundledOgFonts();
    const element = buildOgCardSatoriElement(options);
    const svg = await satori(element as unknown as ReactNode, {
      width: OG_WIDTH,
      height: OG_HEIGHT,
      fonts,
    });
    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: OG_WIDTH },
      font: { loadSystemFonts: false },
    });
    const pngBuffer = resvg.render().asPng();
    const bytes = new Uint8Array(pngBuffer);
    if (!isValidPngBytes(bytes)) {
      throw new Error('Resvg rendered invalid PNG output.');
    }
    return { bytes, fallback: false };
  } catch (err: unknown) {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'og_png_render_fallback',
        error: err instanceof Error ? err.message : 'Unknown OG render error',
      }),
    );
    const fallbackBytes = new Uint8Array(loadStaticFallbackPng());
    return { bytes: fallbackBytes, fallback: true };
  }
}

export async function renderOgCardPng(
  options: OgCardOptions = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const { bytes } = await renderOgCardPngWithMeta(options);
  return bytes;
}
