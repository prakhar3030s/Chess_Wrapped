import { THEMES } from '../themes/tokens.js';
import type {
  BentoCopyConfig,
  ChessWrappedStats,
  ExportPngOptions,
  ExportPngResult,
  PreviewRatio,
  ThemeTokens,
} from '../types/index.js';
import {
  formatCompactMoves,
  formatEloDeltaPill,
  formatHandlesText,
  formatPeakBadgeText,
  formatPlatformSplitText,
  getBannerLabelColor,
  getBentoCopyConfig,
  getSpotlightTileData,
} from '../utils/bentoCopy.js';
import { waitForFontsReady } from '../utils/fonts.js';
import { generateQrMatrix, getQrThemeColors } from '../utils/qrCode.js';
import {
  drawCarbonGlassOnCanvas,
  drawEditorialPosterOnCanvas,
  drawHeroGridOnCanvas,
  drawPopBentoOnCanvas,
} from './bentoLayoutCanvas.js';
import {
  computeItalicSerifSafeBounds,
  fitFontSizeToWidth,
  truncateCanvasText,
  wrapAndClampCanvasLines,
} from './canvasGeometry.js';

export function generateExportFilename(
  displayName: string,
  year: number,
  ratio: PreviewRatio,
): string {
  const rawSlug = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const slug = rawSlug || 'player';
  return `chess-wrapped-${slug}-${year}-${ratio.replace(':', 'x')}.png`;
}

function dataUrlToPngBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary =
    typeof atob === 'function' ? atob(base64) : Buffer.from(base64, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((result) => resolve(result), 'image/png');
      } catch {
        resolve(null);
      }
    });
    if (blob) {
      return blob;
    }
  }

  if (typeof canvas.toDataURL === 'function') {
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrlToPngBlob(dataUrl);
  }

  throw new Error('Canvas PNG export is unavailable in this environment.');
}

function drawBentoCardOnCanvas(
  ctx: CanvasRenderingContext2D,
  params: {
    stats: ChessWrappedStats;
    theme: ThemeTokens;
    copy: BentoCopyConfig;
    options: ExportPngOptions;
    offsetX: number;
    offsetY: number;
    cardSize: number;
  },
): void {
  const { stats, theme, copy, options, offsetX, offsetY, cardSize } = params;
  if (theme.layoutArchetype === 'pop-bento') {
    drawPopBentoOnCanvas(ctx, params);
    return;
  }
  if (theme.layoutArchetype === 'hero-grid') {
    drawHeroGridOnCanvas(ctx, params);
    return;
  }
  if (theme.layoutArchetype === 'editorial-poster') {
    drawEditorialPosterOnCanvas(ctx, params);
    return;
  }
  if (theme.layoutArchetype === 'carbon-glass') {
    drawCarbonGlassOnCanvas(ctx, params);
    return;
  }
  const s = cardSize / 1080;

  const pad = 36 * s;
  const x0 = offsetX + pad;
  const w = cardSize - pad * 2;
  let y = offsetY + pad;

  // Card background & outer brutalist border
  ctx.fillStyle = theme.bg;
  ctx.fillRect(offsetX, offsetY, cardSize, cardSize);
  ctx.strokeStyle = theme.outerBorder;
  ctx.lineWidth = Math.max(2, 4 * s);
  ctx.strokeRect(offsetX + 2 * s, offsetY + 2 * s, cardSize - 4 * s, cardSize - 4 * s);

  // ================= SLOT 1: HEADER =================
  const monoSize = 56 * s;
  ctx.fillStyle = theme.limeBg;
  ctx.fillRect(x0, y, monoSize, monoSize);
  ctx.strokeStyle = theme.outerBorder;
  ctx.lineWidth = Math.max(1.5, 3 * s);
  ctx.strokeRect(x0, y, monoSize, monoSize);

  ctx.fillStyle = theme.limeText;
  ctx.font = `800 ${Math.round(24 * s)}px Syne, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(stats.monogram || 'CW', x0 + monoSize / 2, y + monoSize / 2 + 1 * s);

  // Peak ELO Badge (right)
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const peakBadge = formatPeakBadgeText(stats);
  ctx.font = `700 ${Math.round(15 * s)}px "JetBrains Mono", monospace`;
  const pillTextW = ctx.measureText(peakBadge).width;
  const pillW = pillTextW + 28 * s;
  const pillH = 36 * s;
  const pillX = x0 + w - pillW;
  const pillY = y + 10 * s;

  ctx.fillStyle = theme.surface;
  ctx.fillRect(pillX, pillY, pillW, pillH);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = Math.max(1, 2 * s);
  ctx.strokeRect(pillX, pillY, pillW, pillH);
  ctx.fillStyle = theme.text;
  ctx.textBaseline = 'middle';
  ctx.fillText(peakBadge, pillX + 14 * s, pillY + pillH / 2);

  // Title & Clamped Handles
  ctx.textBaseline = 'top';
  const textX = x0 + monoSize + 16 * s;
  const maxHeaderTextW = Math.max(40, pillX - textX - 14 * s);
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(26 * s)}px Syne, sans-serif`;
  const titleText = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `MY ${stats.year}`,
    maxHeaderTextW,
  );
  ctx.fillText(titleText, textX, y + 4 * s);

  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
  const handlesText = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    formatHandlesText(stats),
    maxHeaderTextW,
  );
  ctx.fillText(handlesText, textX, y + 34 * s);

  y += 68 * s;
  ctx.fillStyle = theme.border;
  ctx.fillRect(x0, y, w, Math.max(1, 2 * s));
  y += 16 * s;

  // ================= SLOT 2 & SLOT 3: TOP LARGE BLOCKS =================
  const gap = 16 * s;
  const halfW = (w - gap) / 2;
  const topH = 240 * s;
  const cardInnerPad = 20 * s;
  const halfInnerW = halfW - cardInnerPad * 2;

  // Slot 2: Top-Left (Games Played + Platform Split + 12-Month Bars)
  ctx.fillStyle = theme.limeBg;
  ctx.fillRect(x0, y, halfW, topH);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = Math.max(1, 2 * s);
  ctx.strokeRect(x0, y, halfW, topH);

  ctx.fillStyle = theme.limeText;
  ctx.font = `700 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('GAMES PLAYED', x0 + cardInnerPad, y + 18 * s);

  const gamesFit = fitFontSizeToWidth({
    text: stats.totalGames.toLocaleString(),
    startFontSize: 56 * s,
    minFontSize: 28 * s,
    maxWidth: halfInnerW,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(gamesFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(gamesFit.text, x0 + cardInnerPad, y + 42 * s);

  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  const splitText = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    formatPlatformSplitText(stats),
    halfInnerW,
  );
  ctx.globalAlpha = 0.85;
  ctx.fillText(splitText, x0 + cardInnerPad, y + 108 * s);
  ctx.globalAlpha = 1;

  // 12-Month Bar Chart
  const months = Array.from({ length: 12 }, (_, idx) => stats.monthlyCounts[idx] ?? 0);
  const maxMonth = Math.max(1, ...months);
  const barGap = 4 * s;
  const barW = (halfInnerW - 11 * barGap) / 12;
  const barMaxH = 74 * s;
  const barBottomY = y + topH - 18 * s;

  months.forEach((count, i) => {
    const bh = count > 0 ? Math.max(6 * s, (count / maxMonth) * barMaxH) : 4 * s;
    ctx.fillStyle = theme.limeText;
    ctx.globalAlpha = count > 0 ? 0.35 + (count / maxMonth) * 0.65 : 0.22;
    ctx.fillRect(x0 + cardInnerPad + i * (barW + barGap), barBottomY - bh, barW, bh);
  });
  ctx.globalAlpha = 1;

  // Slot 3: Top-Right (Win / Tilt Rate + ELO Delta Pill + Tilt/Streak Footer)
  const rx = x0 + halfW + gap;
  ctx.fillStyle = theme.redBg;
  ctx.fillRect(rx, y, halfW, topH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(rx, y, halfW, topH);

  // ELO Delta Pill
  const deltaText = formatEloDeltaPill(stats);
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  const deltaW = ctx.measureText(deltaText).width + 18 * s;
  const deltaH = 26 * s;
  const deltaX = rx + halfW - cardInnerPad - deltaW;
  const deltaY = y + 14 * s;

  ctx.strokeStyle = theme.redText;
  ctx.lineWidth = Math.max(1, 1.5 * s);
  ctx.strokeRect(deltaX, deltaY, deltaW, deltaH);
  ctx.fillStyle = theme.redText;
  ctx.textBaseline = 'middle';
  ctx.fillText(deltaText, deltaX + 9 * s, deltaY + deltaH / 2);

  ctx.textBaseline = 'top';
  ctx.font = `700 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
  const winLabel = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    copy.winTileLabel,
    Math.max(40, deltaX - (rx + cardInnerPad) - 8 * s),
  );
  ctx.fillText(winLabel, rx + cardInnerPad, y + 18 * s);

  const winRateFit = fitFontSizeToWidth({
    text: `${stats.winRate}%`,
    startFontSize: 56 * s,
    minFontSize: 28 * s,
    maxWidth: halfInnerW,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(winRateFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(winRateFit.text, rx + cardInnerPad, y + 46 * s);

  // Divider above Slot 3 footer
  ctx.fillStyle = theme.redText;
  ctx.globalAlpha = 0.25;
  ctx.fillRect(rx + cardInnerPad, y + topH - 46 * s, halfInnerW, Math.max(1, 1.5 * s));
  ctx.globalAlpha = 1;

  ctx.font = `700 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
  const winFooter = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    copy.winTileFooter,
    halfInnerW,
  );
  ctx.fillText(winFooter, rx + cardInnerPad, y + topH - 34 * s);

  y += topH + gap;

  // ================= SLOT 4: MIDDLE ROW 3x =================
  const thirdW = (w - gap * 2) / 3;
  const midH = 134 * s;
  const midPad = 16 * s;
  const midInnerW = thirdW - midPad * 2;

  const spotlightData = getSpotlightTileData(stats, options.spotlight, options.copyMode);
  const midBlocks = [
    {
      bg: theme.lavBg,
      fg: theme.lavText,
      lbl: 'PEAK ELO',
      val: stats.peakRating > 0 ? stats.peakRating.toLocaleString() : 'UNRATED',
      sub: `${stats.peakFormat.toUpperCase()} • ${stats.peakPlatform === 'lichess' ? 'LICHESS' : 'CHESS.COM'}`,
    },
    {
      bg: theme.amberBg,
      fg: theme.amberText,
      lbl: 'TOTAL MOVES',
      val: formatCompactMoves(stats.totalMoves),
      sub: `${stats.avgMoves}/GM • ${stats.pawnKm}KM`,
    },
    {
      bg: theme.cobaltBg,
      fg: theme.cobaltText,
      lbl: spotlightData.label,
      val: spotlightData.value,
      sub: spotlightData.sublabel,
    },
  ];

  midBlocks.forEach((b, i) => {
    const bx = x0 + i * (thirdW + gap);
    ctx.fillStyle = b.bg;
    ctx.fillRect(bx, y, thirdW, midH);
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = Math.max(1, 2 * s);
    ctx.strokeRect(bx, y, thirdW, midH);

    ctx.fillStyle = b.fg;
    ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
    ctx.globalAlpha = 0.85;
    const lblClamped = truncateCanvasText((c) => ctx.measureText(c).width, b.lbl, midInnerW);
    ctx.fillText(lblClamped, bx + midPad, y + 16 * s);
    ctx.globalAlpha = 1;

    const valFit = fitFontSizeToWidth({
      text: b.val,
      startFontSize: 36 * s,
      minFontSize: 22 * s,
      maxWidth: midInnerW,
      measureAtSize: (size, candidate) => {
        ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
        return ctx.measureText(candidate).width;
      },
    });
    ctx.font = `800 ${Math.round(valFit.fontSize)}px Syne, sans-serif`;
    ctx.fillText(valFit.text, bx + midPad, y + 42 * s);

    ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
    ctx.globalAlpha = 0.88;
    const subClamped = truncateCanvasText((c) => ctx.measureText(c).width, b.sub, midInnerW);
    ctx.fillText(subClamped, bx + midPad, y + midH - 32 * s);
    ctx.globalAlpha = 1;
  });

  y += midH + gap;

  // ================= SLOT 5: OPENING DNA =================
  const dnaH = 118 * s;
  const dnaPad = 18 * s;
  const dnaInnerW = w - dnaPad * 2;
  ctx.fillStyle = theme.surface;
  ctx.fillRect(x0, y, w, dnaH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(x0, y, w, dnaH);

  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('OPENING DNA', x0 + dnaPad, y + 14 * s);

  const dnaRightText =
    stats.openings.length > 0 ? `TOP ${stats.openings.length} FAMILIES` : 'NO DATA';
  ctx.textAlign = 'right';
  ctx.fillText(dnaRightText, x0 + w - dnaPad, y + 14 * s);
  ctx.textAlign = 'left';

  const barY = y + 38 * s;
  const barH = 22 * s;
  if (stats.openings.length > 0) {
    let bx = x0 + dnaPad;
    const sumPct = stats.openings.reduce((acc, o) => acc + Math.max(0, o.pct), 0);
    stats.openings.forEach((op, i) => {
      const pctShare = sumPct > 0 ? Math.max(0, op.pct) / sumPct : 1 / stats.openings.length;
      const segW = pctShare * dnaInnerW;
      ctx.fillStyle = theme.dnaColors[i % theme.dnaColors.length];
      ctx.fillRect(bx, barY, segW, barH);
      bx += segW;
    });
    ctx.strokeStyle = theme.border;
    ctx.strokeRect(x0 + dnaPad, barY, dnaInnerW, barH);

    // Legend: up to 4 openings in a clean 2-column or 4-item row
    const legendOps = stats.openings.slice(0, 4);
    const colW = dnaInnerW / Math.min(2, legendOps.length);
    legendOps.forEach((op, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const lx = x0 + dnaPad + col * colW;
      const ly = y + 72 * s + row * 20 * s;

      ctx.fillStyle = theme.dnaColors[idx % theme.dnaColors.length];
      ctx.fillRect(lx, ly + 3 * s, 8 * s, 8 * s);

      ctx.fillStyle = theme.text;
      ctx.font = `500 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
      const itemText = truncateCanvasText(
        (c) => ctx.measureText(c).width,
        `${op.name} ${op.pct}%`,
        colW - 22 * s,
      );
      ctx.fillText(itemText, lx + 14 * s, ly);
    });
  } else {
    ctx.fillStyle = theme.bg;
    ctx.fillRect(x0 + dnaPad, barY, dnaInnerW, barH);
    ctx.strokeStyle = theme.border;
    ctx.strokeRect(x0 + dnaPad, barY, dnaInnerW, barH);
    ctx.fillStyle = theme.muted;
    ctx.font = `500 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
    ctx.fillText('No classified openings', x0 + dnaPad, y + 76 * s);
  }

  y += dnaH + gap;

  // ================= SLOT 6: EDITORIAL BANNER =================
  const banH = 88 * s;
  ctx.fillStyle = theme.bannerBg;
  ctx.fillRect(x0, y, w, banH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(x0, y, w, banH);

  ctx.fillStyle = getBannerLabelColor(theme);
  ctx.font = `700 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'middle';
  ctx.fillText(copy.bannerLabel, x0 + 20 * s, y + banH / 2);
  const leftLabelW = ctx.measureText(copy.bannerLabel).width;

  const archetypeBounds = computeItalicSerifSafeBounds({
    boxX: x0,
    boxWidth: w,
    leftReservedWidth: leftLabelW + 20 * s,
    startFontSize: 42 * s,
    minFontSize: 24 * s,
    innerPad: 20 * s,
    text: copy.archetypeTitle,
    measureText: (fontSize, candidate) => {
      ctx.textAlign = 'left';
      ctx.font = `italic 400 ${Math.round(fontSize)}px "Instrument Serif", serif`;
      const m = ctx.measureText(candidate);
      return {
        width: m.width,
        actualBoundingBoxRight: m.actualBoundingBoxRight,
      };
    },
  });

  ctx.fillStyle = theme.bannerText;
  ctx.font = `italic 400 ${Math.round(archetypeBounds.fontSize)}px "Instrument Serif", serif`;
  ctx.textAlign = 'right';
  ctx.fillText(archetypeBounds.text, archetypeBounds.safeRight, y + banH / 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  y += banH + gap;

  // ================= SLOT 7: 53x7 BOARD MATRIX =================
  const matH = 204 * s;
  ctx.fillStyle = theme.surface;
  ctx.fillRect(x0, y, w, matH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(x0, y, w, matH);

  const cols = Math.max(0, stats.heatmapColumns);
  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(`${cols}-WEEK BOARD MATRIX`, x0 + 18 * s, y + 14 * s);
  ctx.textAlign = 'right';
  ctx.fillText(`${stats.hoursPlayed.toLocaleString()} HRS PLAYED`, x0 + w - 18 * s, y + 14 * s);
  ctx.textAlign = 'left';

  if (cols > 0 && stats.heatmapMatrix.length > 0) {
    const cellGap = 3 * s;
    const innerMatW = w - 36 * s;
    const cellSize = (innerMatW - (cols - 1) * cellGap) / cols;
    const gridH = 7 * cellSize + 6 * cellGap;
    const gridStartY = y + 40 * s + Math.max(0, (matH - 54 * s - gridH) / 2);

    const positiveValues = stats.heatmapMatrix.filter(
      (v): v is number => typeof v === 'number' && v > 0,
    );
    const maxHeat = Math.max(1, ...positiveValues);

    for (let col = 0; col < cols; col++) {
      for (let row = 0; row < 7; row++) {
        const val = stats.heatmapMatrix[col * 7 + row] ?? null;
        const cx = x0 + 18 * s + col * (cellSize + cellGap);
        const cy = gridStartY + row * (cellSize + cellGap);

        if (val === null) {
          ctx.fillStyle = theme.bg;
          ctx.globalAlpha = 0.18;
          ctx.fillRect(cx, cy, cellSize, cellSize);
        } else if (val === 0) {
          ctx.fillStyle = theme.heat[0];
          ctx.globalAlpha = (col + row) % 2 === 1 ? 0.85 : 1;
          ctx.fillRect(cx, cy, cellSize, cellSize);
        } else {
          const lvl = Math.min(4, Math.ceil((val / maxHeat) * 4));
          ctx.fillStyle = theme.heat[lvl];
          ctx.globalAlpha = 1;
          ctx.fillRect(cx, cy, cellSize, cellSize);
        }
      }
    }
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = theme.muted;
    ctx.font = `500 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('No matrix data', x0 + w / 2, y + matH / 2 + 8 * s);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
  }

  // ================= SLOT 8: FOOTER =================
  const footerY = offsetY + cardSize - 34 * s;
  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(`CHESSWRAPPED.COM // ${stats.year}`, x0, footerY);

  ctx.textAlign = 'right';
  const tzText = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    stats.timeZone || 'UTC',
    w * 0.45,
  );
  ctx.fillText(tzText, x0 + w, footerY);
  ctx.textAlign = 'left';
}

function drawStoryFrame916(
  ctx: CanvasRenderingContext2D,
  params: {
    stats: ChessWrappedStats;
    theme: ThemeTokens;
    copy: BentoCopyConfig;
    options: ExportPngOptions;
  },
): void {
  const { stats, theme, copy, options } = params;

  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, 1080, 1920);

  // Top Header (strictly inside y in [72, 316] <= 320)
  ctx.fillStyle = theme.muted;
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`MY ${stats.year} IN 64 SQUARES`, 540, 88);

  ctx.textAlign = 'left';
  const headerBounds = computeItalicSerifSafeBounds({
    boxX: 40,
    boxWidth: 1000,
    leftReservedWidth: 0,
    startFontSize: 80,
    minFontSize: 48,
    innerPad: 32,
    align: 'center',
    text: copy.archetypeTitle,
    measureText: (fontSize, candidate) => {
      ctx.textAlign = 'left';
      ctx.font = `italic 400 ${Math.round(fontSize)}px "Instrument Serif", serif`;
      const m = ctx.measureText(candidate);
      return {
        width: m.width,
        actualBoundingBoxRight: m.actualBoundingBoxRight,
      };
    },
  });

  ctx.fillStyle = theme.id === 'editorial' ? theme.text : theme.bannerText;
  ctx.font = `italic 400 ${Math.round(headerBounds.fontSize)}px "Instrument Serif", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(headerBounds.text, 540, 172);

  // Verdict caption: wrapped & clamped to max 2 lines in y in [228, 312]
  ctx.fillStyle = theme.text;
  ctx.font = '500 20px "Space Grotesk", sans-serif';
  ctx.textBaseline = 'top';
  const verdictLines = wrapAndClampCanvasLines(
    (c) => ctx.measureText(c).width,
    copy.storyVerdict,
    920,
    2,
  );
  verdictLines.forEach((line, idx) => {
    ctx.fillText(line, 540, 228 + idx * 28);
  });
  ctx.textAlign = 'left';

  // Centered 1000x1000 Bento Card at (40, 340)
  drawBentoCardOnCanvas(ctx, {
    stats,
    theme,
    copy,
    options,
    offsetX: 40,
    offsetY: 340,
    cardSize: 1000,
  });

  // Bottom Footer (y in [1400, 1840])
  const footerLeftX = 40;
  const qrSize = 164;
  const qrX = 1040 - qrSize;
  const qrY = 1538;
  const maxFooterTextW = qrX - footerLeftX - 32;

  ctx.fillStyle = theme.text;
  ctx.font = '700 28px "JetBrains Mono", monospace';
  ctx.fillText('CHESSWRAPPED.COM', footerLeftX, 1554);

  ctx.fillStyle = theme.muted;
  ctx.font = '500 18px "JetBrains Mono", monospace';
  ctx.fillText('ZERO LOGIN • CHESS.COM + LICHESS', footerLeftX, 1598);

  ctx.font = '500 16px "JetBrains Mono", monospace';
  const clampedUrl = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    options.shareUrl,
    maxFooterTextW,
  );
  ctx.fillText(clampedUrl, footerLeftX, 1636);

  // Scannable Dark-on-Light QR Block (164x164, quietZone = 3, integer module size)
  const qr = generateQrMatrix(options.shareUrl, 3);
  const qrColors = getQrThemeColors(theme);
  const modulePx = Math.max(1, Math.floor(qrSize / qr.totalSize));
  const qrDrawSize = qr.totalSize * modulePx;
  const originX = qrX + Math.floor((qrSize - qrDrawSize) / 2);
  const originY = qrY + Math.floor((qrSize - qrDrawSize) / 2);

  ctx.fillStyle = qrColors.bgColor;
  ctx.fillRect(qrX, qrY, qrSize, qrSize);

  ctx.fillStyle = qrColors.fgColor;
  for (let row = 0; row < qr.size; row++) {
    for (let col = 0; col < qr.size; col++) {
      if (qr.modules[row][col]) {
        ctx.fillRect(
          originX + (col + qr.quietZone) * modulePx,
          originY + (row + qr.quietZone) * modulePx,
          modulePx,
          modulePx,
        );
      }
    }
  }

  ctx.strokeStyle = theme.outerBorder;
  ctx.lineWidth = 2;
  ctx.strokeRect(qrX, qrY, qrSize, qrSize);
}

export async function exportBentoPng(options: ExportPngOptions): Promise<ExportPngResult> {
  const fontStatus = await waitForFontsReady(options.fontTimeoutMs ?? 3000);

  if (typeof document === 'undefined') {
    throw new Error('Document is unavailable for PNG export.');
  }

  const width = 1080 as const;
  const height: 1080 | 1920 = options.ratio === '9:16' ? 1920 : 1080;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for PNG export.');
  }

  const theme = THEMES[options.themeId] ?? THEMES.neon;
  const copy = getBentoCopyConfig(options.stats, options.copyMode);

  if (options.ratio === '1:1') {
    drawBentoCardOnCanvas(ctx, {
      stats: options.stats,
      theme,
      copy,
      options,
      offsetX: 0,
      offsetY: 0,
      cardSize: 1080,
    });
  } else {
    drawStoryFrame916(ctx, {
      stats: options.stats,
      theme,
      copy,
      options,
    });
  }

  const blob = await canvasToPngBlob(canvas);
  const filename = generateExportFilename(
    options.stats.displayName,
    options.stats.year,
    options.ratio,
  );

  return {
    blob,
    filename,
    width,
    height,
    fontsReady: fontStatus.ready,
    fontsTimedOut: fontStatus.timedOut,
  };
}

export function triggerPngDownload(blob: Blob, filename: string): void {
  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return;
  }

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.style.display = 'none';

  try {
    document.body.appendChild(link);
    link.click();
  } finally {
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
    setTimeout(() => {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl);
      }
    }, 1000);
  }
}
