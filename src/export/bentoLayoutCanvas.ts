import { SITE_DOMAIN } from '../config/site.js';
import type {
  BentoCopyConfig,
  ChessWrappedStats,
  ExportPngOptions,
  ThemeTokens,
} from '../types/index.js';
import {
  derivePeakMoments,
  formatCompactMoves,
  formatHandlesText,
  formatPeakBadgeText,
  getSpotlightTileData,
} from '../utils/bentoCopy.js';
import { fitFontSizeToWidth, truncateCanvasText } from './canvasGeometry.js';
import { drawClippedAvatarImage } from './canvasShared.js';

export interface ThemeCanvasDrawParams {
  stats: ChessWrappedStats;
  theme: ThemeTokens;
  copy: BentoCopyConfig;
  options: ExportPngOptions;
  offsetX: number;
  offsetY: number;
  cardSize: number;
  avatarImage?: HTMLImageElement | null;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.lineTo(x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.lineTo(x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.lineTo(x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.closePath();
  }
}

function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
): void {
  ctx.fillStyle = color;
  if (
    typeof ctx.beginPath === 'function' &&
    typeof ctx.fill === 'function' &&
    (typeof ctx.roundRect === 'function' ||
      (typeof ctx.moveTo === 'function' &&
        typeof ctx.lineTo === 'function' &&
        typeof ctx.closePath === 'function'))
  ) {
    drawRoundedRectPath(ctx, x, y, w, h, r);
    ctx.fill();
  } else {
    ctx.fillRect(x, y, w, h);
  }
}

function strokeRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  color: string,
  lineWidth: number,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  if (
    typeof ctx.beginPath === 'function' &&
    typeof ctx.stroke === 'function' &&
    (typeof ctx.roundRect === 'function' ||
      (typeof ctx.moveTo === 'function' &&
        typeof ctx.lineTo === 'function' &&
        typeof ctx.closePath === 'function'))
  ) {
    drawRoundedRectPath(ctx, x, y, w, h, r);
    ctx.stroke();
  } else {
    ctx.strokeRect(x, y, w, h);
  }
}

function drawHeatmapMatrix(
  ctx: CanvasRenderingContext2D,
  stats: ChessWrappedStats,
  theme: ThemeTokens,
  x: number,
  y: number,
  width: number,
  height: number,
  s: number,
): void {
  const cols = Math.max(1, Math.floor(stats.heatmapColumns) || 53);
  const gap = Math.max(1.5, 3 * s);
  const cellW = (width - (cols - 1) * gap) / cols;
  const cellH = (height - 6 * gap) / 7;
  const cellSize = Math.max(2, Math.min(cellW, cellH));
  const usedH = cellSize * 7 + gap * 6;
  const yStart = y + (height - usedH) / 2;

  const maxHeat = Math.max(
    1,
    ...stats.heatmapMatrix.filter((v): v is number => typeof v === 'number' && v > 0),
  );

  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < 7; r++) {
      const idx = c * 7 + r;
      const val = stats.heatmapMatrix[idx];
      const isNull = val === null || val === undefined;
      const level = isNull || val === 0 ? 0 : Math.min(4, Math.ceil((val / maxHeat) * 4));
      ctx.globalAlpha = isNull ? 0.14 : 1;
      fillRoundedRect(
        ctx,
        x + c * (cellSize + gap),
        yStart + r * (cellSize + gap),
        cellSize,
        cellSize,
        2.5 * s,
        theme.heat[level],
      );
    }
  }
  ctx.globalAlpha = 1;
}

export function isDemoStats(stats: Pick<ChessWrappedStats, 'isLegend' | 'dataSource'>): boolean {
  return Boolean(stats.isLegend && stats.dataSource !== 'live');
}

export function drawDemoDisclaimerStamp(
  ctx: CanvasRenderingContext2D,
  theme: ThemeTokens,
  centerX: number,
  y: number,
  s: number,
): void {
  const label = 'DEMO SNAPSHOT • ILLUSTRATIVE DATA';
  const fontSize = Math.max(10, Math.round(13 * s));
  ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
  const textW = ctx.measureText(label).width;
  const pillW = textW + 24 * s;
  const pillH = 22 * s;
  const pillX = centerX - pillW / 2;

  fillRoundedRect(ctx, pillX, y, pillW, pillH, 6 * s, theme.amberBg);
  ctx.fillStyle = theme.amberText;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, centerX, y + pillH / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  theme: ThemeTokens,
  year: number,
  x0: number,
  w: number,
  yBottom: number,
  s: number,
  brandText: string,
  rightText: string,
  showIcon: boolean,
): void {
  const fontSize = Math.round(18 * s);
  ctx.font = `700 ${fontSize}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  if (showIcon) {
    fillRoundedRect(ctx, x0, yBottom - 10 * s, 20 * s, 20 * s, 5 * s, theme.text);
    ctx.fillStyle = theme.text;
    ctx.fillText(brandText, x0 + 30 * s, yBottom);
  } else {
    ctx.fillStyle = theme.muted;
    ctx.fillText(brandText, x0, yBottom);
  }

  ctx.textAlign = 'right';
  ctx.fillStyle = theme.muted;
  ctx.fillText(rightText || `WRAPPED ${year}`, x0 + w, yBottom);
  ctx.textAlign = 'left';
}

export function drawPopBentoOnCanvas(
  ctx: CanvasRenderingContext2D,
  params: ThemeCanvasDrawParams,
): void {
  const { stats, theme, copy, options, offsetX, offsetY, cardSize, avatarImage } = params;
  const s = cardSize / 1080;
  const pad = 44 * s;
  const x0 = offsetX + pad;
  const w = cardSize - pad * 2;
  let y = offsetY + pad;
  const peaks = derivePeakMoments(stats);
  const spotlightData = getSpotlightTileData(stats, options.spotlight, options.copyMode);

  fillRoundedRect(ctx, offsetX, offsetY, cardSize, cardSize, 0, theme.bg);
  if (isDemoStats(stats)) {
    drawDemoDisclaimerStamp(ctx, theme, offsetX + cardSize / 2, offsetY + 6 * s, s);
  }

  // Header
  const avSize = 96 * s;
  if (
    !avatarImage ||
    !drawClippedAvatarImage(ctx, avatarImage, x0, y, avSize, 20 * s, 'rounded-square')
  ) {
    fillRoundedRect(ctx, x0, y, avSize, avSize, 20 * s, theme.limeBg);
    ctx.fillStyle = theme.limeText;
    ctx.font = `800 ${Math.round(36 * s)}px Syne, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stats.monogram || 'CW', x0 + avSize / 2, y + avSize / 2);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(52 * s)}px Syne, sans-serif`;
  ctx.fillText(`My ${stats.year}`, x0 + avSize + 24 * s, y + 6 * s);

  const handleStr = truncateCanvasText(
    (t) => ctx.measureText(t).width,
    formatHandlesText(stats),
    w - avSize - 240 * s,
  );
  ctx.font = `500 ${Math.round(22 * s)}px "JetBrains Mono", monospace`;
  ctx.fillStyle = theme.muted;
  ctx.fillText(handleStr, x0 + avSize + 24 * s, y + 64 * s);

  const badgeText =
    stats.peakRating > 0 ? `Peak ${stats.peakRating.toLocaleString('en-US')}` : 'Unrated';
  ctx.font = `700 ${Math.round(18 * s)}px "JetBrains Mono", monospace`;
  const badgeW = ctx.measureText(badgeText).width + 28 * s;
  fillRoundedRect(
    ctx,
    x0 + w - badgeW,
    y + 54 * s,
    badgeW,
    34 * s,
    17 * s,
    theme.pillBadgeBg ?? '#FFFFFF',
  );
  ctx.fillStyle = theme.pillBadgeText ?? '#0A0A0A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, x0 + w - badgeW / 2, y + 71 * s);

  y += avSize + 28 * s;
  const gap = 18 * s;
  const halfW = (w - gap) / 2;
  const topH = 250 * s;

  // Top-Left Lime
  fillRoundedRect(ctx, x0, y, halfW, topH, 28 * s, theme.limeBg);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.limeText;
  ctx.font = `700 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('GAMES PLAYED', x0 + 26 * s, y + 24 * s);
  const popGamesFit = fitFontSizeToWidth({
    text: stats.totalGames.toLocaleString('en-US'),
    startFontSize: 72 * s,
    minFontSize: 32 * s,
    maxWidth: halfW - 52 * s,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(popGamesFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(popGamesFit.text, x0 + 26 * s, y + 56 * s);

  const months = Array.from({ length: 12 }, (_, idx) => stats.monthlyCounts[idx] ?? 0);
  const maxMonth = Math.max(1, ...months);
  const barGap = 6 * s;
  const barW = (halfW - 52 * s - barGap * 11) / 12;
  months.forEach((c, idx) => {
    const isPeak = c > 0 && c === maxMonth;
    const bh = c === 0 ? 10 * s : Math.max(18 * s, (c / maxMonth) * 76 * s);
    fillRoundedRect(
      ctx,
      x0 + 26 * s + idx * (barW + barGap),
      y + topH - 22 * s - bh,
      barW,
      bh,
      4 * s,
      isPeak ? '#0A0A0A' : 'rgba(10,10,10,0.28)',
    );
  });

  // Top-Right Pink
  const rx = x0 + halfW + gap;
  fillRoundedRect(ctx, rx, y, halfW, topH, 28 * s, theme.redBg);
  ctx.fillStyle = theme.redText;
  ctx.font = `700 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(copy.mode === 'roast' ? 'WIN RATE' : 'WIN RATE • STREAK', rx + 26 * s, y + 24 * s);
  const popWinRateFit = fitFontSizeToWidth({
    text: `${stats.winRate}%`,
    startFontSize: 72 * s,
    minFontSize: 32 * s,
    maxWidth: halfW - 52 * s,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(popWinRateFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(popWinRateFit.text, rx + 26 * s, y + 56 * s);
  ctx.font = `700 ${Math.round(17 * s)}px "JetBrains Mono", monospace`;
  const popWinSublabel =
    copy.mode === 'roast'
      ? copy.winTileFooter
      : `Best streak: ${peaks.longestStreakDays} ${peaks.longestStreakDays === 1 ? 'day' : 'days'}`;
  ctx.fillText(
    truncateCanvasText((t) => ctx.measureText(t).width, popWinSublabel, halfW - 52 * s),
    rx + 26 * s,
    y + 144 * s,
  );

  const pipGap = 8 * s;
  const pipW = (halfW - 52 * s - pipGap * 6) / 7;
  const filledPips = Math.min(7, Math.max(0, peaks.longestStreakDays));
  for (let i = 0; i < 7; i++) {
    ctx.globalAlpha = i < filledPips ? 1 : 0.25;
    fillRoundedRect(
      ctx,
      rx + 26 * s + i * (pipW + pipGap),
      y + topH - 52 * s,
      pipW,
      30 * s,
      7 * s,
      theme.redText,
    );
  }
  ctx.globalAlpha = 1;

  y += topH + gap;

  // Middle Row 3 tiles
  const thirdW = (w - gap * 2) / 3;
  const midH = 185 * s;
  const midTiles = [
    {
      bg: theme.lavBg,
      fg: theme.lavText,
      label: 'PEAK ELO',
      val: stats.peakRating > 0 ? stats.peakRating.toLocaleString('en-US') : '—',
      sparkle: false,
    },
    {
      bg: theme.amberBg,
      fg: theme.amberText,
      label: 'TOTAL MOVES',
      val: formatCompactMoves(stats.totalMoves),
      sparkle: false,
    },
    {
      bg: theme.cobaltBg,
      fg: theme.cobaltText,
      label: spotlightData.label,
      val: spotlightData.value,
      sparkle: true,
    },
  ];
  midTiles.forEach((tile, i) => {
    const bx = x0 + i * (thirdW + gap);
    fillRoundedRect(ctx, bx, y, thirdW, midH, 24 * s, tile.bg);
    ctx.fillStyle = tile.fg;
    ctx.font = `700 ${Math.round(15 * s)}px "JetBrains Mono", monospace`;
    ctx.fillText(
      truncateCanvasText((t) => ctx.measureText(t).width, tile.label, thirdW - 44 * s),
      bx + 22 * s,
      y + 22 * s,
    );
    if (tile.sparkle) {
      ctx.font = `700 ${Math.round(30 * s)}px sans-serif`;
      ctx.textAlign = 'right';
      ctx.fillText('✦', bx + thirdW - 20 * s, y + 18 * s);
      ctx.textAlign = 'left';
    }
    const tileValFit = fitFontSizeToWidth({
      text: tile.val,
      startFontSize: 44 * s,
      minFontSize: 22 * s,
      maxWidth: thirdW - 44 * s,
      measureAtSize: (size, candidate) => {
        ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
        return ctx.measureText(candidate).width;
      },
    });
    ctx.font = `800 ${Math.round(tileValFit.fontSize)}px Syne, sans-serif`;
    ctx.fillText(tileValFit.text, bx + 22 * s, y + midH - 68 * s);
  });

  y += midH + 22 * s;

  // Opening DNA pill bar
  ctx.fillStyle = '#D1D5DB';
  ctx.font = `700 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('OPENINGS', x0, y);
  y += 28 * s;

  const barH = 22 * s;
  if (typeof ctx.beginPath === 'function' && typeof ctx.roundRect === 'function') {
    ctx.save();
    drawRoundedRectPath(ctx, x0, y, w, barH, barH / 2);
    ctx.clip();
  }
  const topOpenings = stats.openings.slice(0, 5);
  const sumPct = topOpenings.reduce((acc, o) => acc + Math.max(0, o.pct), 0) || 100;
  let segX = x0;
  topOpenings.forEach((op, i) => {
    const segW = (Math.max(0, op.pct) / sumPct) * w;
    ctx.fillStyle = theme.dnaColors[i % theme.dnaColors.length];
    ctx.fillRect(segX, y, segW + 1, barH);
    segX += segW;
  });
  if (typeof ctx.beginPath === 'function' && typeof ctx.roundRect === 'function') {
    ctx.restore();
  }

  y += barH + 14 * s;
  ctx.font = `500 ${Math.round(15 * s)}px "JetBrains Mono", monospace`;
  const legendText = topOpenings
    .slice(0, 4)
    .map((o) => `${o.name} ${o.pct}%`)
    .join('  •  ');
  ctx.fillStyle = '#E5E7EB';
  ctx.fillText(
    truncateCanvasText((t) => ctx.measureText(t).width, legendText, w),
    x0,
    y,
  );

  y += 34 * s;

  // Outlined Banner
  const banH = 82 * s;
  strokeRoundedRect(ctx, x0, y, w, banH, 18 * s, 'rgba(255,255,255,0.72)', Math.max(1.5, 2 * s));
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#D1D5DB';
  ctx.font = `700 ${Math.round(17 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(copy.bannerLabel, x0 + 26 * s, y + banH / 2);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#FFFFFF';
  const popBannerFit = fitFontSizeToWidth({
    text: copy.archetypeTitle,
    startFontSize: 36 * s,
    minFontSize: 20 * s,
    maxWidth: w - 260 * s,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(popBannerFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(popBannerFit.text, x0 + w - 26 * s, y + banH / 2);
  ctx.textAlign = 'left';

  y += banH + 22 * s;
  const heatH = Math.max(88 * s, offsetY + cardSize - 68 * s - y);
  drawHeatmapMatrix(ctx, stats, theme, x0, y, w, heatH, s);

  drawFooter(
    ctx,
    theme,
    stats.year,
    x0,
    w,
    offsetY + cardSize - 32 * s,
    s,
    SITE_DOMAIN,
    `WRAPPED ${stats.year}`,
    true,
  );
}

export function drawHeroGridOnCanvas(
  ctx: CanvasRenderingContext2D,
  params: ThemeCanvasDrawParams,
): void {
  const { stats, theme, copy, options, offsetX, offsetY, cardSize, avatarImage } = params;
  const s = cardSize / 1080;
  const pad = 52 * s;
  const x0 = offsetX + pad;
  const w = cardSize - pad * 2;
  let y = offsetY + pad;
  const peaks = derivePeakMoments(stats);
  const spotlightData = getSpotlightTileData(stats, options.spotlight, options.copyMode);
  const accentBg = theme.accentTileBg ?? theme.limeBg;
  const accentFg = theme.accentTileText ?? theme.limeText;

  fillRoundedRect(ctx, offsetX, offsetY, cardSize, cardSize, 0, theme.bg);
  if (isDemoStats(stats)) {
    drawDemoDisclaimerStamp(ctx, theme, offsetX + cardSize / 2, offsetY + 6 * s, s);
  }

  // Header
  const avSize = 52 * s;
  if (
    !avatarImage ||
    !drawClippedAvatarImage(ctx, avatarImage, x0, y, avSize, 12 * s, 'rounded-square')
  ) {
    fillRoundedRect(ctx, x0, y, avSize, avSize, 12 * s, accentBg);
    ctx.fillStyle = accentFg;
    ctx.font = `800 ${Math.round(20 * s)}px Syne, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stats.monogram || 'CW', x0 + avSize / 2, y + avSize / 2);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = theme.text;
  ctx.font = `700 ${Math.round(22 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(
    truncateCanvasText((t) => ctx.measureText(t).width, formatHandlesText(stats), w - 180 * s),
    x0 + avSize + 18 * s,
    y + avSize / 2,
  );
  ctx.textAlign = 'right';
  ctx.fillText(String(stats.year), x0 + w, y + avSize / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  y += avSize + 34 * s;
  ctx.fillStyle = theme.text;
  ctx.font = `700 ${Math.round(34 * s)}px Syne, sans-serif`;
  ctx.fillText('This year I played', x0, y);
  y += 42 * s;
  ctx.fillStyle = accentBg;
  const heroGamesFit = fitFontSizeToWidth({
    text: stats.totalGames.toLocaleString('en-US'),
    startFontSize: 130 * s,
    minFontSize: 48 * s,
    maxWidth: w,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(heroGamesFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(heroGamesFit.text, x0, y);
  y += 136 * s;
  ctx.fillStyle = theme.text;
  const heroSubFit = fitFontSizeToWidth({
    text: `games. ${formatPeakBadgeText(stats)}.`,
    startFontSize: 34 * s,
    minFontSize: 20 * s,
    maxWidth: w,
    measureAtSize: (size, candidate) => {
      ctx.font = `700 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `700 ${Math.round(heroSubFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(heroSubFit.text, x0, y);

  y += 66 * s;
  const gap = 18 * s;
  const halfW = (w - gap) / 2;
  const tileH = 116 * s;
  const gridItems = [
    { label: 'BEST STREAK', value: `${peaks.longestStreakDays} days`, filled: true },
    { label: spotlightData.label, value: spotlightData.value, filled: false },
    { label: 'BEST MONTH', value: peaks.bestMonth, filled: false },
    { label: 'BEST DAY', value: peaks.bestDay, filled: false },
    { label: 'TOP OPENING', value: stats.openings[0]?.name ?? 'Unclassified', filled: false },
    { label: copy.bannerLabel, value: copy.archetypeTitle, filled: true },
  ];

  gridItems.forEach((item, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const bx = x0 + col * (halfW + gap);
    const by = y + row * (tileH + gap);

    if (item.filled) {
      fillRoundedRect(ctx, bx, by, halfW, tileH, 22 * s, accentBg);
    } else {
      fillRoundedRect(ctx, bx, by, halfW, tileH, 22 * s, theme.surface);
      strokeRoundedRect(ctx, bx, by, halfW, tileH, 22 * s, theme.border, Math.max(1.5, 2 * s));
    }
    ctx.fillStyle = item.filled ? accentFg : theme.muted;
    ctx.globalAlpha = item.filled ? 0.8 : 1;
    ctx.font = `700 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
    ctx.fillText(
      truncateCanvasText((t) => ctx.measureText(t).width, item.label, halfW - 44 * s),
      bx + 22 * s,
      by + 22 * s,
    );
    ctx.globalAlpha = 1;
    ctx.fillStyle = item.filled ? accentFg : theme.text;
    const itemValFit = fitFontSizeToWidth({
      text: item.value,
      startFontSize: 30 * s,
      minFontSize: 18 * s,
      maxWidth: halfW - 44 * s,
      measureAtSize: (size, candidate) => {
        ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
        return ctx.measureText(candidate).width;
      },
    });
    ctx.font = `800 ${Math.round(itemValFit.fontSize)}px Syne, sans-serif`;
    ctx.fillText(itemValFit.text, bx + 22 * s, by + 56 * s);
  });

  y += tileH * 3 + gap * 2 + 24 * s;
  const alsoLine = stats.openings
    .slice(1, 5)
    .map((o) => o.name.toUpperCase())
    .join(' • ');
  if (alsoLine) {
    ctx.fillStyle = theme.muted;
    ctx.font = `700 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
    ctx.fillText(
      truncateCanvasText((t) => ctx.measureText(t).width, `ALSO: ${alsoLine}`, w),
      x0,
      y,
    );
    y += 32 * s;
  }

  const heatH = Math.max(76 * s, offsetY + cardSize - 68 * s - y);
  drawHeatmapMatrix(ctx, stats, theme, x0, y, w, heatH, s);

  drawFooter(
    ctx,
    theme,
    stats.year,
    x0,
    w,
    offsetY + cardSize - 32 * s,
    s,
    SITE_DOMAIN,
    `WRAPPED ${stats.year}`,
    true,
  );
}

export function drawEditorialPosterOnCanvas(
  ctx: CanvasRenderingContext2D,
  params: ThemeCanvasDrawParams,
): void {
  const { stats, theme, copy, options, offsetX, offsetY, cardSize, avatarImage } = params;
  const s = cardSize / 1080;
  const pad = 52 * s;
  const x0 = offsetX + pad;
  const w = cardSize - pad * 2;
  let y = offsetY + pad;
  const peaks = derivePeakMoments(stats);
  const spotlightData = getSpotlightTileData(stats, options.spotlight, options.copyMode);
  const ruleColor = theme.dividerColor ?? theme.text;

  fillRoundedRect(ctx, offsetX, offsetY, cardSize, cardSize, 0, theme.bg);
  if (isDemoStats(stats)) {
    drawDemoDisclaimerStamp(ctx, theme, offsetX + cardSize / 2, offsetY + 6 * s, s);
  }

  // Header
  const avSize = 96 * s;
  if (
    !avatarImage ||
    !drawClippedAvatarImage(ctx, avatarImage, x0, y, avSize, 22 * s, 'rounded-square')
  ) {
    fillRoundedRect(ctx, x0, y, avSize, avSize, 22 * s, '#0A0A0A');
    ctx.fillStyle = theme.bg;
    ctx.font = `800 ${Math.round(36 * s)}px Syne, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stats.monogram || 'CW', x0 + avSize / 2, y + avSize / 2);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(52 * s)}px Syne, sans-serif`;
  ctx.fillText(`My ${stats.year}`, x0 + avSize + 24 * s, y + 6 * s);
  ctx.font = `700 ${Math.round(22 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(
    truncateCanvasText(
      (t) => ctx.measureText(t).width,
      formatHandlesText(stats),
      w - avSize - 240 * s,
    ),
    x0 + avSize + 24 * s,
    y + 66 * s,
  );

  const badgeText =
    stats.peakRating > 0 ? `Peak ${stats.peakRating.toLocaleString('en-US')}` : 'Unrated';
  ctx.font = `700 ${Math.round(19 * s)}px "JetBrains Mono", monospace`;
  const badgeW = ctx.measureText(badgeText).width + 34 * s;
  fillRoundedRect(
    ctx,
    x0 + w - badgeW,
    y + 26 * s,
    badgeW,
    42 * s,
    21 * s,
    theme.pillBadgeBg ?? '#0A0A0A',
  );
  ctx.fillStyle = theme.pillBadgeText ?? '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, x0 + w - badgeW / 2, y + 47 * s);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  y += avSize + 28 * s;

  // Top Heatmap Band
  drawHeatmapMatrix(ctx, stats, theme, x0, y, w, 128 * s, s);
  y += 154 * s;

  // 2-Column Editorial Split
  const colW = w / 2 - 20 * s;
  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('TOP OPENINGS', x0, y);
  ctx.fillText('PEAK MOMENTS', x0 + w / 2 + 12 * s, y);

  let ly = y + 32 * s;
  stats.openings.slice(0, 5).forEach((op, idx) => {
    ctx.fillStyle = theme.muted;
    ctx.font = `700 ${Math.round(18 * s)}px "JetBrains Mono", monospace`;
    ctx.fillText(String(idx + 1), x0, ly + 4 * s);
    ctx.fillStyle = theme.text;
    ctx.font = `800 ${Math.round(28 * s)}px Syne, sans-serif`;
    ctx.fillText(
      truncateCanvasText((t) => ctx.measureText(t).width, op.name, colW - 28 * s),
      x0 + 28 * s,
      ly,
    );
    ly += 42 * s;
  });

  const rx = x0 + w / 2 + 12 * s;
  let ry = y + 32 * s;
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(30 * s)}px Syne, sans-serif`;
  ctx.fillText(
    truncateCanvasText((t) => ctx.measureText(t).width, peaks.bestMonth, colW),
    rx,
    ry,
  );
  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(18 * s)}px "Space Grotesk", sans-serif`;
  ctx.fillText('Best month', rx, ry + 33 * s);
  ry += 72 * s;
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(30 * s)}px Syne, sans-serif`;
  ctx.fillText(
    truncateCanvasText((t) => ctx.measureText(t).width, peaks.bestDay, colW),
    rx,
    ry,
  );
  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(18 * s)}px "Space Grotesk", sans-serif`;
  ctx.fillText('Best day', rx, ry + 33 * s);
  ry += 72 * s;
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(26 * s)}px Syne, sans-serif`;
  ctx.fillText(
    truncateCanvasText((t) => ctx.measureText(t).width, copy.archetypeTitle, colW),
    rx,
    ry,
  );
  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(18 * s)}px "Space Grotesk", sans-serif`;
  ctx.fillText(
    truncateCanvasText((t) => ctx.measureText(t).width, copy.bannerLabel, colW),
    rx,
    ry + 33 * s,
  );

  y += 264 * s;

  // 3 Rule Rows
  const rows = [
    { label: 'GAMES PLAYED', value: stats.totalGames.toLocaleString('en-US') },
    {
      label: copy.winTileLabel,
      value: `${stats.winRate}%`,
    },
    { label: spotlightData.label, value: spotlightData.value },
  ];

  rows.forEach((row) => {
    ctx.fillStyle = ruleColor;
    ctx.fillRect(x0, y, w, Math.max(1.5, 2 * s));
    ctx.textBaseline = 'middle';
    ctx.fillStyle = theme.text;
    ctx.font = `700 ${Math.round(18 * s)}px "JetBrains Mono", monospace`;
    const rowLabelW = ctx.measureText(row.label).width;
    ctx.fillText(row.label, x0, y + 58 * s);

    const rowValFit = fitFontSizeToWidth({
      text: row.value,
      startFontSize: 76 * s,
      minFontSize: 28 * s,
      maxWidth: Math.max(80 * s, w - Math.max(220 * s, rowLabelW + 28 * s)),
      measureAtSize: (size, candidate) => {
        ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
        return ctx.measureText(candidate).width;
      },
    });
    ctx.textAlign = 'right';
    ctx.font = `800 ${Math.round(rowValFit.fontSize)}px Syne, sans-serif`;
    ctx.fillText(rowValFit.text, x0 + w, y + 58 * s);
    ctx.textAlign = 'left';
    y += 116 * s;
  });

  drawFooter(
    ctx,
    theme,
    stats.year,
    x0,
    w,
    offsetY + cardSize - 32 * s,
    s,
    SITE_DOMAIN,
    `WRAPPED ${stats.year}`,
    true,
  );
}

export function drawCarbonGlassOnCanvas(
  ctx: CanvasRenderingContext2D,
  params: ThemeCanvasDrawParams,
): void {
  const { stats, theme, copy, options, offsetX, offsetY, cardSize, avatarImage } = params;
  const s = cardSize / 1080;
  const pad = 48 * s;
  const x0 = offsetX + pad;
  const w = cardSize - pad * 2;
  let y = offsetY + pad;
  const peaks = derivePeakMoments(stats);
  const spotlightData = getSpotlightTileData(stats, options.spotlight, options.copyMode);
  const dotColor = theme.statusDotColor ?? '#38E176';

  fillRoundedRect(ctx, offsetX, offsetY, cardSize, cardSize, 0, theme.bg);
  if (isDemoStats(stats)) {
    drawDemoDisclaimerStamp(ctx, theme, offsetX + cardSize / 2, offsetY + 6 * s, s);
  }

  // Subtle hairline grid
  ctx.strokeStyle = 'rgba(255,255,255,0.035)';
  ctx.lineWidth = Math.max(1, 1 * s);
  const step = 42 * s;
  if (
    typeof ctx.beginPath === 'function' &&
    typeof ctx.moveTo === 'function' &&
    typeof ctx.lineTo === 'function' &&
    typeof ctx.stroke === 'function'
  ) {
    for (let gx = offsetX; gx <= offsetX + cardSize; gx += step) {
      ctx.beginPath();
      ctx.moveTo(gx, offsetY);
      ctx.lineTo(gx, offsetY + cardSize);
      ctx.stroke();
    }
    for (let gy = offsetY; gy <= offsetY + cardSize; gy += step) {
      ctx.beginPath();
      ctx.moveTo(offsetX, gy);
      ctx.lineTo(offsetX + cardSize, gy);
      ctx.stroke();
    }
  }

  // Circular Avatar Header
  const r = 44 * s;
  const drewAvatar =
    avatarImage !== null &&
    avatarImage !== undefined &&
    drawClippedAvatarImage(ctx, avatarImage, x0, y, r * 2, r, 'circle');

  if (drewAvatar) {
    if (
      typeof ctx.beginPath === 'function' &&
      typeof ctx.arc === 'function' &&
      typeof ctx.stroke === 'function'
    ) {
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = Math.max(1.5, 2 * s);
      ctx.beginPath();
      ctx.arc(x0 + r, y + r, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else {
    if (
      typeof ctx.beginPath === 'function' &&
      typeof ctx.arc === 'function' &&
      typeof ctx.fill === 'function'
    ) {
      ctx.fillStyle = '#141816';
      ctx.beginPath();
      ctx.arc(x0 + r, y + r, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.2)';
      ctx.lineWidth = Math.max(1.5, 2 * s);
      if (typeof ctx.stroke === 'function') ctx.stroke();
    } else {
      ctx.fillStyle = '#141816';
      ctx.fillRect(x0, y, r * 2, r * 2);
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${Math.round(30 * s)}px "Space Grotesk", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(stats.monogram || 'CW', x0 + r, y + r);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${Math.round(38 * s)}px "Space Grotesk", sans-serif`;
  ctx.fillText(
    truncateCanvasText(
      (t) => ctx.measureText(t).width,
      formatHandlesText(stats),
      w - r * 2 - 40 * s,
    ),
    x0 + r * 2 + 24 * s,
    y + 10 * s,
  );
  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(22 * s)}px "Space Grotesk", sans-serif`;
  ctx.fillText(`${stats.year} Year in Chess`, x0 + r * 2 + 24 * s, y + 54 * s);

  y += r * 2 + 28 * s;

  // Heatmap Glass Panel
  const heatCardH = 196 * s;
  fillRoundedRect(ctx, x0, y, w, heatCardH, 22 * s, 'rgba(20,24,22,0.9)');
  strokeRoundedRect(
    ctx,
    x0,
    y,
    w,
    heatCardH,
    22 * s,
    'rgba(255,255,255,0.1)',
    Math.max(1, 1.5 * s),
  );
  drawHeatmapMatrix(ctx, stats, theme, x0 + 24 * s, y + 22 * s, w - 48 * s, 118 * s, s);
  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(18 * s)}px "Space Grotesk", sans-serif`;
  ctx.fillText(
    `${formatCompactMoves(stats.totalMoves)} moves across ${stats.totalGames.toLocaleString('en-US')} games in ${stats.year}`,
    x0 + 24 * s,
    y + heatCardH - 38 * s,
  );

  y += heatCardH + 20 * s;

  // 2x4 Dark Glass Grid
  const gap = 16 * s;
  const halfW = (w - gap) / 2;
  const tileH = 132 * s;
  const tiles = [
    {
      label: 'Peak rating',
      value:
        stats.peakRating > 0
          ? `${stats.peakRating.toLocaleString('en-US')} ${stats.peakFormat}`
          : 'Unrated',
    },
    { label: 'Longest streak', value: `${peaks.longestStreakDays} days` },
    { label: 'Total games', value: stats.totalGames.toLocaleString('en-US') },
    { label: 'Most active month', value: peaks.bestMonth },
    { label: 'Most active day', value: peaks.bestDay },
    { label: spotlightData.label, value: spotlightData.value },
    { label: 'Top opening', value: stats.openings[0]?.name ?? 'Unclassified' },
    { label: 'Chess class', value: copy.archetypeTitle },
  ];

  tiles.forEach((tile, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const bx = x0 + col * (halfW + gap);
    const by = y + row * (tileH + gap);

    fillRoundedRect(ctx, bx, by, halfW, tileH, 20 * s, 'rgba(20,24,22,0.9)');
    strokeRoundedRect(
      ctx,
      bx,
      by,
      halfW,
      tileH,
      20 * s,
      'rgba(255,255,255,0.09)',
      Math.max(1, 1.5 * s),
    );

    // Emerald dot
    if (
      typeof ctx.beginPath === 'function' &&
      typeof ctx.arc === 'function' &&
      typeof ctx.fill === 'function'
    ) {
      ctx.fillStyle = dotColor;
      ctx.beginPath();
      ctx.arc(bx + 26 * s, by + 34 * s, 4.5 * s, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = dotColor;
      ctx.fillRect(bx + 22 * s, by + 30 * s, 8 * s, 8 * s);
    }

    ctx.fillStyle = theme.muted;
    ctx.font = `500 ${Math.round(18 * s)}px "Space Grotesk", sans-serif`;
    ctx.fillText(
      truncateCanvasText((t) => ctx.measureText(t).width, tile.label, halfW - 60 * s),
      bx + 42 * s,
      by + 24 * s,
    );

    ctx.fillStyle = '#FFFFFF';
    const tileValFit = fitFontSizeToWidth({
      text: tile.value,
      startFontSize: 34 * s,
      minFontSize: 18 * s,
      maxWidth: halfW - 48 * s,
      measureAtSize: (size, candidate) => {
        ctx.font = `700 ${Math.round(size)}px "Space Grotesk", sans-serif`;
        return ctx.measureText(candidate).width;
      },
    });
    ctx.font = `700 ${Math.round(tileValFit.fontSize)}px "Space Grotesk", sans-serif`;
    ctx.fillText(tileValFit.text, bx + 24 * s, by + 64 * s);
  });

  drawFooter(
    ctx,
    theme,
    stats.year,
    x0,
    w,
    offsetY + cardSize - 28 * s,
    s,
    SITE_DOMAIN,
    `Chess Wrapped ${stats.year}`,
    false,
  );
}
