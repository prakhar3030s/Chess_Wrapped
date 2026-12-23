import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALLOWED_AVATAR_HOSTS,
  ARCHIVE_CONCURRENCY,
  CACHE_TTL_MS,
  CHESSCOM_API_BASE,
  DEFAULT_MAX_GAMES,
  EDGE_CACHE_TTL_SECONDS,
  LICHESS_API_BASE,
  MIDNIGHT_END_HOUR,
  MIDNIGHT_START_HOUR,
  MIDNIGHT_WINDOW_LABEL,
  ONE_MORE_GAME_WINDOW_MS,
  TILT_WINDOW_MS,
} from '../src/config/constants';
import {
  getDefaultSeasonYear,
  getSeasonDateBoundsUtc,
  getSupportedSeasonYears,
  isSupportedSeasonYear,
  MIN_SEASON_YEAR,
  normalizeSeasonYear,
} from '../src/config/season';
import {
  CHESS_WRAPPED_USER_AGENT,
  DEFAULT_SITE_URL,
  getSiteUrl,
  SITE_DISPLAY_HOST,
  SITE_DOMAIN,
  SITE_URL,
} from '../src/config/site';
import { SAMPLE_LEGENDS } from '../src/data/sampleLegends';
import { handleOgEdgeRequest } from '../src/edge/ogHandler';
import { handleWrappedEdgeRequest } from '../src/edge/wrappedHandler';
import { getContrastRatio, getRelativeLuminance } from '../src/themes/contrast';
import { THEME_ORDER, THEMES } from '../src/themes/tokens';
import type { ArchetypeId, ChessWrappedStats, SpotlightMetricId, ThemeId } from '../src/types';
import {
  CLEAN_ARCHETYPE_TITLES,
  formatCompactMoves,
  formatHandlesText,
  formatPlatformSplitText,
  getBannerLabelColor,
  getBentoCopyConfig,
  getSpotlightTileData,
  truncateDomText,
} from '../src/utils/bentoCopy';
import { generateQrMatrix, getQrThemeColors } from '../src/utils/qrCode';
import {
  buildShareableWrappedUrl,
  buildWrappedSearchParams,
  parseWrappedSearchParams,
} from '../src/utils/urlParams';

function makeStats(overrides: Partial<ChessWrappedStats> = {}): ChessWrappedStats {
  const base = structuredClone(SAMPLE_LEGENDS[0].stats);
  return {
    ...base,
    ...overrides,
  };
}

const EXPECTED_FINDER_7X7: readonly (readonly boolean[])[] = [
  [true, true, true, true, true, true, true],
  [true, false, false, false, false, false, true],
  [true, false, true, true, true, false, true],
  [true, false, true, true, true, false, true],
  [true, false, true, true, true, false, true],
  [true, false, false, false, false, false, true],
  [true, true, true, true, true, true, true],
];

function expectFinderPatternAt(modules: boolean[][], startRow: number, startCol: number): void {
  for (let r = 0; r < 7; r++) {
    for (let c = 0; c < 7; c++) {
      expect(
        modules[startRow + r][startCol + c],
        `Mismatch at finder (${startRow + r}, ${startCol + c})`,
      ).toBe(EXPECTED_FINDER_7X7[r][c]);
    }
  }
}

describe('P3-M1: buildShareableWrappedUrl', () => {
  it('builds URL from active handles and strips leading @ symbols', () => {
    const url = buildShareableWrappedUrl({
      cc: ' @Hikaru ',
      li: '@@GMHikaru',
      y: 2026,
      theme: 'editorial',
      origin: 'https://chesswrapped.com',
      pathname: '/',
    });

    expect(url).toBe('https://chesswrapped.com/?cc=Hikaru&li=GMHikaru&y=2026&theme=editorial');
  });

  it('uses Legend fallback handles when active handles are empty and prefers active when present', () => {
    const legendFallbackUrl = buildShareableWrappedUrl({
      cc: '',
      li: '',
      fallbackCc: '@Hikaru',
      fallbackLi: 'DrNykterstein',
      y: 2026,
      theme: 'felt',
      origin: 'https://chesswrapped.com',
      pathname: '/',
    });
    expect(legendFallbackUrl).toBe(
      'https://chesswrapped.com/?cc=Hikaru&li=DrNykterstein&y=2026&theme=felt',
    );

    const activeOverrideUrl = buildShareableWrappedUrl({
      cc: 'ActiveCC',
      li: '',
      fallbackCc: 'LegendCC',
      fallbackLi: '@LegendLI',
      y: 2025,
      theme: 'midnight',
      origin: 'https://chesswrapped.com',
      pathname: '/',
    });
    expect(activeOverrideUrl).toBe(
      'https://chesswrapped.com/?cc=ActiveCC&li=LegendLI&y=2025&theme=midnight',
    );
  });

  it('normalizes custom origin and pathname without producing double slashes', () => {
    const url = buildShareableWrappedUrl({
      cc: 'Magnus',
      y: 2026,
      theme: 'neon',
      origin: 'https://wrapped.example.com///',
      pathname: '//wrapped//share',
    });
    expect(url).toBe('https://wrapped.example.com/wrapped/share?cc=Magnus&y=2026&theme=neon');

    const noLeadingSlashPath = buildShareableWrappedUrl({
      cc: 'EricRosen',
      y: 2026,
      theme: 'neon',
      origin: 'https://wrapped.example.com/',
      pathname: '2026',
    });
    expect(noLeadingSlashPath).toBe(
      'https://wrapped.example.com/2026?cc=EricRosen&y=2026&theme=neon',
    );
  });

  it('falls back on invalid theme, invalid year, and null/empty origin', () => {
    const url = buildShareableWrappedUrl({
      cc: 'Levy',
      y: 2022,
      theme: 'synthwave' as ThemeId,
      origin: 'null',
      pathname: '',
    });
    expect(url).toBe('https://chesswrapped.com/?cc=Levy&y=2026&theme=neon');

    const emptyOriginUrl = buildShareableWrappedUrl({
      li: 'Rosen',
      y: 2025,
      theme: 'felt',
      origin: '',
      pathname: '/',
    });
    expect(emptyOriginUrl).toBe('https://chesswrapped.com/?li=Rosen&y=2025&theme=felt');
  });
});

describe('P3-M1: generateQrMatrix & getQrThemeColors', () => {
  it('generates valid square QR matrices with exact 7x7 finder patterns and quiet zone for short and long URLs', () => {
    const shortUrl = 'https://chesswrapped.com/?cc=Hikaru&y=2026&theme=neon';
    const longUrl = buildShareableWrappedUrl({
      cc: 'VeryLongGrandmasterChessComUsername_2026',
      li: 'EquallyLongLichessTournamentHandle_2026',
      y: 2026,
      theme: 'midnight',
      origin: 'https://chesswrapped.com',
      pathname: '/wrapped/2026/share',
    });

    for (const [label, url, quietZone] of [
      ['short', shortUrl, 2],
      ['long', longUrl, 3],
    ] as const) {
      const qr = generateQrMatrix(url, quietZone);
      expect(qr.url, label).toBe(url);
      expect(qr.size, label).toBeGreaterThanOrEqual(21);
      expect(qr.quietZone, label).toBe(quietZone);
      expect(qr.totalSize, label).toBe(qr.size + quietZone * 2);
      expect(qr.modules, label).toHaveLength(qr.size);

      for (const row of qr.modules) {
        expect(row, label).toHaveLength(qr.size);
        for (const cell of row) {
          expect(typeof cell).toBe('boolean');
        }
      }

      // Top-left, top-right, bottom-left 7x7 finder patterns
      expectFinderPatternAt(qr.modules, 0, 0);
      expectFinderPatternAt(qr.modules, 0, qr.size - 7);
      expectFinderPatternAt(qr.modules, qr.size - 7, 0);

      // 1-module white separator around each finder pattern
      for (let i = 0; i < 8; i++) {
        expect(qr.modules[7][i]).toBe(false);
        expect(qr.modules[i][7]).toBe(false);
        expect(qr.modules[7][qr.size - 8 + i]).toBe(false);
        expect(qr.modules[i][qr.size - 8]).toBe(false);
        expect(qr.modules[qr.size - 8][i]).toBe(false);
        expect(qr.modules[qr.size - 8 + i][7]).toBe(false);
      }
    }

    const shortQr = generateQrMatrix(shortUrl);
    const longQr = generateQrMatrix(longUrl);
    expect(longQr.size).toBeGreaterThan(shortQr.size);
  });

  it('defaults empty or whitespace URLs and clamps invalid quiet zones safely', () => {
    const emptyQr = generateQrMatrix('   ', -4);
    expect(emptyQr.url).toBe('https://chesswrapped.com');
    expect(emptyQr.quietZone).toBe(0);
    expect(emptyQr.totalSize).toBe(emptyQr.size);
    expect(emptyQr.size).toBeGreaterThanOrEqual(21);
  });

  it('enforces dark-on-light QR polarity with high contrast across all 4 themes', () => {
    for (const themeId of THEME_ORDER) {
      const theme = THEMES[themeId];
      const { fgColor, bgColor } = getQrThemeColors(theme);

      expect(getRelativeLuminance(bgColor), `${themeId} bg lighter than fg`).toBeGreaterThan(
        getRelativeLuminance(fgColor),
      );
      expect(getContrastRatio(fgColor, bgColor), `${themeId} QR contrast`).toBeGreaterThanOrEqual(
        7,
      );
    }

    expect(getQrThemeColors(THEMES.editorial)).toEqual({
      bgColor: THEMES.editorial.bg,
      fgColor: THEMES.editorial.text,
    });
    expect(getQrThemeColors(THEMES.neon)).toEqual({
      bgColor: THEMES.neon.text,
      fgColor: THEMES.neon.bg,
    });
  });
});

describe('P3-M1: bentoCopy helpers', () => {
  const ALL_ARCHETYPES: readonly ArchetypeId[] = [
    'bullet_addict',
    'tilt_spiral',
    'flag_hunter',
    'endgame_grinder',
    'gambiteer',
    'system_robot',
    'giant_killer',
    'weekend_warrior',
  ];

  it('maps all 8 ArchetypeId values cleanly in both roast and clean modes', () => {
    for (const id of ALL_ARCHETYPES) {
      const stats = makeStats({
        archetype: {
          id,
          name: `Roast Name ${id}`,
          roast: `Roast verdict for ${id}.`,
        },
        peakRating: 2150,
        peakFormat: 'Blitz',
        totalGames: 1234,
        winRate: 56,
      });

      const roastCopy = getBentoCopyConfig(stats, 'roast');
      expect(roastCopy.mode).toBe('roast');
      expect(roastCopy.winTileLabel).toBe('WIN / TILT RATE');
      expect(roastCopy.bannerLabel).toBe('CHESS CLASS');
      expect(roastCopy.archetypeTitle).toBe(`Roast Name ${id}`);
      expect(roastCopy.storyVerdict).toBe(`Roast verdict for ${id}.`);

      const cleanCopy = getBentoCopyConfig(stats, 'clean');
      expect(cleanCopy.mode).toBe('clean');
      expect(cleanCopy.winTileLabel).toBe('WIN RATE');
      expect(cleanCopy.bannerLabel).toBe('PLAYER PROFILE');
      expect(cleanCopy.archetypeTitle).toBe(CLEAN_ARCHETYPE_TITLES[id]);
      expect(cleanCopy.archetypeTitle.length).toBeGreaterThan(0);
      expect(cleanCopy.storyVerdict).toBe('1,234 games at 56% win rate • Peak 2,150 Blitz.');
    }
  });

  it('handles zero-tilt, active tilt, streak (bestHeater), and unrated clean verdict fallbacks', () => {
    const activeStats = makeStats({
      worstTilt: {
        losses: 6,
        minutes: 34,
        dateStr: '2026-04-12',
        eloDrop: 48,
        startTimestamp: 1,
        endTimestamp: 2,
      },
      bestHeater: {
        wins: 11,
        startTimestamp: 1,
        endTimestamp: 2,
        dateStr: '2026-05-01',
        eloGain: 75,
      },
    });
    expect(getBentoCopyConfig(activeStats, 'roast').winTileFooter).toBe('WORST TILT: 6L IN 34M');
    expect(getBentoCopyConfig(activeStats, 'clean').winTileFooter).toBe('BEST STREAK: 11 WINS');

    const calmUnratedStats = makeStats({
      year: 2026,
      totalGames: 42,
      wins: 20,
      draws: 10,
      losses: 12,
      winRate: 48,
      peakRating: 0,
      worstTilt: {
        losses: 1,
        minutes: 5,
        dateStr: '2026-01-01',
        eloDrop: 8,
        startTimestamp: 1,
        endTimestamp: 2,
      },
      bestHeater: {
        wins: 1,
        startTimestamp: 1,
        endTimestamp: 2,
        dateStr: '2026-01-02',
        eloGain: 8,
      },
    });
    expect(getBentoCopyConfig(calmUnratedStats, 'roast').winTileFooter).toBe('TILT: 0 SPIRALS');
    expect(getBentoCopyConfig(calmUnratedStats, 'clean').winTileFooter).toBe('20W • 10D • 12L');
    expect(getBentoCopyConfig(calmUnratedStats, 'clean').storyVerdict).toBe(
      '42 games played in 2026 at 48% win rate.',
    );

    const nullHeaterStats = makeStats({
      wins: 5,
      draws: 2,
      losses: 3,
      bestHeater: null,
    });
    expect(getBentoCopyConfig(nullHeaterStats, 'clean').winTileFooter).toBe('5W • 2D • 3L');
  });

  it('returns WCAG AA accessible banner label color for THEMES.editorial and all themes', () => {
    const editorialLabelColor = getBannerLabelColor(THEMES.editorial);
    expect(editorialLabelColor).toBe('#D4CFC4');
    expect(getContrastRatio(editorialLabelColor, THEMES.editorial.bannerBg)).toBeGreaterThanOrEqual(
      4.5,
    );

    for (const id of ['neon', 'felt', 'midnight'] as const) {
      const theme = THEMES[id];
      expect(getBannerLabelColor(theme)).toBe(theme.muted);
      expect(getContrastRatio(getBannerLabelColor(theme), theme.bannerBg)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it('resolves all 4 SpotlightMetricId values for populated data and null/zero edge cases', () => {
    const populated = makeStats({
      year: 2026,
      flagWins: 1245,
      flagPct: 31,
      giantKiller: {
        myRating: 2400,
        oppRating: 2910,
        diff: 510,
        oppName: 'GrandmasterFoe',
        platform: 'chesscom',
        timeClass: 'blitz',
        url: 'https://chess.com/game/1',
      },
      nemesis: {
        oppName: 'DanielNaroditsky',
        oppLower: 'danielnaroditsky',
        platform: 'chesscom',
        games: 30,
        wins: 12,
        draws: 2,
        losses: 16,
        scorePct: 43,
        bySpeed: {
          bullet: { w: 4, d: 0, l: 6 },
          blitz: { w: 8, d: 2, l: 10 },
          rapid: { w: 0, d: 0, l: 0 },
          daily: { w: 0, d: 0, l: 0 },
        },
        lastTimestamp: 1,
      },
      whiteStats: {
        games: 600,
        wins: 340,
        draws: 60,
        losses: 200,
        winRate: 56.6,
        bestOpening: null,
      },
      blackStats: {
        games: 550,
        wins: 270,
        draws: 50,
        losses: 230,
        winRate: 49.4,
        bestOpening: null,
      },
      viralCounters: {
        enPassantCount: 37,
        castling: { kingside: 700, queenside: 120, uncastled: 180, castledRate: 82 },
        underpromotions: { total: 4, knight: 3, bishop: 0, rook: 1 },
      },
      closestFlagEscape: {
        clockSec: 0.2,
        formattedClock: '0.2s',
        oppName: 'Opponent',
        oppRating: 2500,
        timeClass: 'bullet',
        platform: 'chesscom',
        url: 'https://chess.com/game/2',
        timestamp: 1,
      },
    });

    expect(getSpotlightTileData(populated, 'flags_upset', 'roast')).toEqual({
      id: 'flags_upset',
      label: 'FLAGS / UPSET',
      value: '1,245',
      sublabel: 'BEAT 2910',
    });
    expect(getSpotlightTileData(populated, 'flags_upset', 'clean').label).toBe('TIME WINS / UPSET');

    expect(getSpotlightTileData(populated, 'nemesis', 'roast')).toEqual({
      id: 'nemesis',
      label: '2026 NEMESIS',
      value: '12\u201316',
      sublabel: '@DanielNaroditsky',
    });
    expect(getSpotlightTileData(populated, 'nemesis', 'clean').label).toBe('TOUGHEST FOE');

    expect(getSpotlightTileData(populated, 'color_split', 'roast')).toEqual({
      id: 'color_split',
      label: 'W / B WIN %',
      value: '57/49%',
      sublabel: 'W 600 • B 550',
    });

    expect(getSpotlightTileData(populated, 'en_passant_clock', 'roast')).toEqual({
      id: 'en_passant_clock',
      label: 'EN PASSANT',
      value: '37',
      sublabel: 'ESCAPE 0.2s',
    });

    const emptyEdge = makeStats({
      flagWins: 0,
      flagPct: 0,
      giantKiller: null,
      nemesis: null,
      whiteStats: { games: 0, wins: 0, draws: 0, losses: 0, winRate: 0, bestOpening: null },
      blackStats: { games: 0, wins: 0, draws: 0, losses: 0, winRate: 0, bestOpening: null },
      viralCounters: {
        enPassantCount: 0,
        castling: { kingside: 0, queenside: 0, uncastled: 0, castledRate: 0 },
        underpromotions: { total: 0, knight: 0, bishop: 0, rook: 0 },
      },
      closestFlagEscape: null,
    });

    const spotlightIds: SpotlightMetricId[] = [
      'flags_upset',
      'nemesis',
      'color_split',
      'en_passant_clock',
    ];
    for (const id of spotlightIds) {
      expect(getSpotlightTileData(emptyEdge, id, 'roast').id).toBe(id);
    }

    expect(getSpotlightTileData(emptyEdge, 'flags_upset', 'roast')).toEqual({
      id: 'flags_upset',
      label: 'FLAGS / UPSET',
      value: '0',
      sublabel: '0% OF WINS',
    });
    expect(
      getSpotlightTileData(
        makeStats({
          flagWins: 5,
          flagPct: 25,
          giantKiller: {
            myRating: 1500,
            oppRating: 1500,
            diff: 0,
            oppName: 'Equal',
            platform: 'lichess',
            timeClass: 'blitz',
            url: 'https://lichess.org/1',
          },
        }),
        'flags_upset',
        'clean',
      ).sublabel,
    ).toBe('25% OF WINS');

    expect(getSpotlightTileData(emptyEdge, 'nemesis', 'roast')).toEqual({
      id: 'nemesis',
      label: '2026 NEMESIS',
      value: 'NONE',
      sublabel: 'MIN 3 GAMES REQ',
    });
    expect(getSpotlightTileData(emptyEdge, 'color_split', 'clean')).toEqual({
      id: 'color_split',
      label: 'W / B WIN %',
      value: '0/0%',
      sublabel: 'W 0 • B 0',
    });
    expect(getSpotlightTileData(emptyEdge, 'en_passant_clock', 'clean')).toEqual({
      id: 'en_passant_clock',
      label: 'EN PASSANT',
      value: '0',
      sublabel: 'CASTLE 0%',
    });
  });

  it('formats handles, platform split, compact moves, and DOM truncation cleanly', () => {
    expect(
      formatHandlesText(
        makeStats({
          chessComHandle: ' @Hikaru ',
          lichessHandle: '@@GMHikaru',
          displayName: 'Hikaru',
        }),
      ),
    ).toBe('@Hikaru • @GMHikaru');
    expect(
      formatHandlesText(
        makeStats({ chessComHandle: '', lichessHandle: 'EricRosen', displayName: 'Eric' }),
      ),
    ).toBe('@EricRosen');
    expect(
      formatHandlesText(
        makeStats({ chessComHandle: '', lichessHandle: '', displayName: ' @Guest ' }),
      ),
    ).toBe('@Guest');
    expect(
      formatHandlesText(makeStats({ chessComHandle: '', lichessHandle: '', displayName: '' })),
    ).toBe('@Player');

    expect(formatPlatformSplitText(makeStats({ chessComGames: 8940, lichessGames: 1480 }))).toBe(
      '8,940 Chess.com • 1,480 Lichess',
    );
    expect(formatPlatformSplitText(makeStats({ chessComGames: 500, lichessGames: 0 }))).toBe(
      '500 Chess.com',
    );
    expect(formatPlatformSplitText(makeStats({ chessComGames: 0, lichessGames: 250 }))).toBe(
      '250 Lichess',
    );
    expect(formatPlatformSplitText(makeStats({ chessComGames: 0, lichessGames: 0 }))).toBe(
      '0 Games',
    );

    expect(formatCompactMoves(0)).toBe('0');
    expect(formatCompactMoves(-25)).toBe('0');
    expect(formatCompactMoves(Number.NaN)).toBe('0');
    expect(formatCompactMoves(999)).toBe('999');
    expect(formatCompactMoves(1000)).toBe('1.0K');
    expect(formatCompactMoves(385500)).toBe('385.5K');

    expect(truncateDomText('Sicilian Defense', 20)).toBe('Sicilian Defense');
    expect(truncateDomText('Sicilian Defense: Najdorf', 12)).toBe('Sicilian De…');
    expect(truncateDomText('Hello   World', 8)).toBe('Hello…');
    expect(truncateDomText('Hello', 1)).toBe('…');
    expect(truncateDomText('Hello', 0)).toBe('');
  });
});

describe('P1-M3: Dynamic Season, Site, Constants Config & ?legend= URL Support', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rolls over supported season years automatically on Jan 1 2027 and computes leap-year UTC bounds', () => {
    expect(MIN_SEASON_YEAR).toBe(2025);

    const dec2026 = new Date('2026-12-31T23:59:59.999Z');
    expect(getDefaultSeasonYear(dec2026)).toBe(2026);
    expect(getSupportedSeasonYears(dec2026)).toEqual([2026, 2025]);
    expect(isSupportedSeasonYear(2026, dec2026)).toBe(true);
    expect(isSupportedSeasonYear(2027, dec2026)).toBe(false);
    expect(normalizeSeasonYear('2027', dec2026)).toBe(2026);

    const jan2027 = new Date('2027-01-01T00:00:00.000Z');
    expect(getDefaultSeasonYear(jan2027)).toBe(2027);
    expect(getSupportedSeasonYears(jan2027)).toEqual([2027, 2026, 2025]);
    expect(isSupportedSeasonYear(2027, jan2027)).toBe(true);
    expect(isSupportedSeasonYear(2025, jan2027)).toBe(true);
    expect(isSupportedSeasonYear(2024, jan2027)).toBe(false);
    expect(normalizeSeasonYear('2027', jan2027)).toBe(2027);
    expect(normalizeSeasonYear('2024', jan2027)).toBe(2027);
    expect(normalizeSeasonYear('not-a-year', jan2027)).toBe(2027);

    // Leap-year awareness
    expect(getSeasonDateBoundsUtc(2026)).toEqual({
      startMs: Date.UTC(2026, 0, 1, 0, 0, 0, 0),
      endMs: Date.UTC(2026, 11, 31, 23, 59, 59, 999),
      daysInYear: 365,
    });
    expect(getSeasonDateBoundsUtc(2028)).toEqual({
      startMs: Date.UTC(2028, 0, 1, 0, 0, 0, 0),
      endMs: Date.UTC(2028, 11, 31, 23, 59, 59, 999),
      daysInYear: 366,
    });

    // Optional env override
    vi.stubEnv('DEFAULT_SEASON_YEAR', '2028');
    expect(getDefaultSeasonYear(dec2026)).toBe(2028);
    expect(getSupportedSeasonYears(dec2026)).toEqual([2028, 2027, 2026, 2025]);
  });

  it('exposes site config, strips trailing slashes on SITE_URL override, and exports constants', () => {
    expect(DEFAULT_SITE_URL).toBe('https://chesswrapped.com');
    expect(SITE_URL).toBe('https://chesswrapped.com');
    expect(SITE_DOMAIN).toBe('chesswrapped.com');
    expect(SITE_DISPLAY_HOST).toBe('CHESSWRAPPED.COM');
    expect(CHESS_WRAPPED_USER_AGENT).toBe('ChessWrapped/1.0.0 (+https://chesswrapped.com)');

    vi.stubEnv('SITE_URL', 'https://wrapped.example.org///');
    expect(getSiteUrl()).toBe('https://wrapped.example.org');

    expect(CHESSCOM_API_BASE).toBe('https://api.chess.com/pub');
    expect(LICHESS_API_BASE).toBe('https://lichess.org/api');
    expect(DEFAULT_MAX_GAMES).toBe(10_000);
    expect(ARCHIVE_CONCURRENCY).toBe(3);
    expect(CACHE_TTL_MS).toBe(86_400_000);
    expect(EDGE_CACHE_TTL_SECONDS).toBe(86_400);
    expect(ALLOWED_AVATAR_HOSTS.has('images.chesscomfiles.com')).toBe(true);
    expect(ALLOWED_AVATAR_HOSTS.has('chess.com')).toBe(true);
    expect(ALLOWED_AVATAR_HOSTS.has('lichess1.org')).toBe(true);
    expect(MIDNIGHT_START_HOUR).toBe(0);
    expect(MIDNIGHT_END_HOUR).toBe(5);
    expect(MIDNIGHT_WINDOW_LABEL).toBe('00-05H');
    expect(TILT_WINDOW_MS).toBe(45 * 60 * 1000);
    expect(ONE_MORE_GAME_WINDOW_MS).toBe(60 * 1000);
  });

  it('supports ?legend=<id> roundtrip and serializes legend instead of cc/li when set', () => {
    const parsed = parseWrappedSearchParams('?legend=HIKARU&y=2025&theme=editorial');
    expect(parsed).toEqual({
      cc: '',
      li: '',
      legend: 'hikaru',
      y: 2025,
      theme: 'editorial',
      hasExplicitHandle: false,
    });

    const invalidLegend = parseWrappedSearchParams('?legend=unknown_player&cc=Alice&y=2026');
    expect(invalidLegend).toEqual({
      cc: 'Alice',
      li: '',
      y: 2026,
      theme: 'neon',
      hasExplicitHandle: true,
    });

    expect(
      buildWrappedSearchParams({
        legend: 'magnus',
        cc: 'MagnusCarlsen',
        li: 'DrNykterstein',
        y: 2026,
        theme: 'cobalt-lime',
      }),
    ).toBe('?legend=magnus&y=2026&theme=cobalt-lime');

    expect(
      buildShareableWrappedUrl({
        legend: 'rosen',
        cc: 'IMRosen',
        li: 'EricRosen',
        y: 2026,
        theme: 'felt',
        origin: SITE_URL,
        pathname: '/',
      }),
    ).toBe('https://chesswrapped.com/?legend=rosen&y=2026&theme=felt');
  });

  it('returns HTTP 400 on unsupported or non-numeric ?y= in both /api/wrapped and /api/og', async () => {
    for (const badYear of ['abc', '2024', '2099', '2026.5', '']) {
      const wrappedRes = await handleWrappedEdgeRequest(
        new Request(
          `https://chesswrapped.com/api/wrapped?cc=Hikaru&y=${encodeURIComponent(badYear)}`,
        ),
        { rateLimit: false },
      );
      expect(wrappedRes.status, `/api/wrapped y=${badYear}`).toBe(400);

      const ogRes = await handleOgEdgeRequest(
        new Request(`https://chesswrapped.com/api/og?cc=Hikaru&y=${encodeURIComponent(badYear)}`),
        { rateLimit: false },
      );
      expect(ogRes.status, `/api/og y=${badYear}`).toBe(400);
    }
  });
});
