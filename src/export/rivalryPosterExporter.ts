import { THEMES } from '../themes/tokens.js';
import type {
  ChessWrappedStats,
  ExportPngResult,
  ExportRivalryPosterOptions,
  PreviewRatio,
  RivalryComparisonResult,
  ThemeTokens,
} from '../types/index.js';
import { formatHandlesText, getBannerLabelColor } from '../utils/bentoCopy.js';
import { waitForFontsReady } from '../utils/fonts.js';
import { generateQrMatrix, getQrThemeColors } from '../utils/qrCode.js';
import {
  computeItalicSerifSafeBounds,
  fitFontSizeToWidth,
  truncateCanvasText,
  wrapAndClampCanvasLines,
} from './canvasGeometry.js';

function sanitizeSlug(name: string, fallback: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || fallback;
}

export function generateRivalryExportFilename(
  p1Name: string,
  p2Name: string,
  year: number,
  ratio: PreviewRatio,
): string {
  const slug1 = sanitizeSlug(p1Name, 'player-1');
  const slug2 = sanitizeSlug(p2Name, 'player-2');
  return `chess-rivalry-${slug1}-vs-${slug2}-${year}-${ratio.replace(':', 'x')}.png`;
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

function formatMidnightRateText(stats: ChessWrappedStats): string {
  if (stats.midnightGames <= 0 || stats.midnightWinRate === null) {
    return 'N/A (0 GM)';
  }
  return `${stats.midnightWinRate}% (${stats.midnightGames} GM)`;
}

function formatPeakEloText(stats: ChessWrappedStats): string {
  return stats.peakRating > 0 ? stats.peakRating.toLocaleString() : 'UNRATED';
}

function formatTopOpeningText(stats: ChessWrappedStats): string {
  const top = stats.openings[0];
  if (!top || !top.name.trim()) {
    return 'Unclassified';
  }
  return `${top.name} (${top.pct}%)`;
}

function drawRivalryCardOnCanvas(
  ctx: CanvasRenderingContext2D,
  params: {
    comparison: RivalryComparisonResult;
    theme: ThemeTokens;
    offsetX: number;
    offsetY: number;
    cardSize: number;
  },
): void {
  const { comparison, theme, offsetX, offsetY, cardSize } = params;
  const { p1, p2, h2h, hasSharedPlatform, compatibility } = comparison;
  const s = cardSize / 1080;

  const pad = 36 * s;
  const x0 = offsetX + pad;
  const w = cardSize - pad * 2;
  const gap = 14 * s;
  let y = offsetY + pad;

  // Card background & outer brutalist border
  ctx.fillStyle = theme.bg;
  ctx.fillRect(offsetX, offsetY, cardSize, cardSize);
  ctx.strokeStyle = theme.outerBorder;
  ctx.lineWidth = Math.max(2, 4 * s);
  ctx.strokeRect(offsetX + 2 * s, offsetY + 2 * s, cardSize - 4 * s, cardSize - 4 * s);

  // ================= SLOT 1: CORNER A vs CORNER B HEADER =================
  const monoSize = 56 * s;
  const vsW = 76 * s;
  const vsH = 34 * s;
  const vsX = x0 + (w - vsW) / 2;
  const vsY = y + 10 * s;

  // Corner A (P1 Monogram + Name + Handles)
  ctx.fillStyle = theme.limeBg;
  ctx.fillRect(x0, y, monoSize, monoSize);
  ctx.strokeStyle = theme.outerBorder;
  ctx.lineWidth = Math.max(1.5, 3 * s);
  ctx.strokeRect(x0, y, monoSize, monoSize);

  ctx.fillStyle = theme.limeText;
  ctx.font = `800 ${Math.round(22 * s)}px Syne, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(p1.monogram || 'P1', x0 + monoSize / 2, y + monoSize / 2 + 1 * s);

  const p1TextX = x0 + monoSize + 14 * s;
  const maxCornerTextW = Math.max(40, vsX - p1TextX - 14 * s);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(24 * s)}px Syne, sans-serif`;
  const p1Name = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    p1.displayName || 'Player 1',
    maxCornerTextW,
  );
  ctx.fillText(p1Name, p1TextX, y + 4 * s);

  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
  const p1Handles = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    formatHandlesText(p1),
    maxCornerTextW,
  );
  ctx.fillText(p1Handles, p1TextX, y + 34 * s);

  // Center VS Pill
  ctx.fillStyle = theme.surface;
  ctx.fillRect(vsX, vsY, vsW, vsH);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = Math.max(1, 2 * s);
  ctx.strokeRect(vsX, vsY, vsW, vsH);
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(16 * s)}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('VS', vsX + vsW / 2, vsY + vsH / 2);

  // Corner B (P2 Monogram + Name + Handles)
  const p2MonoX = x0 + w - monoSize;
  ctx.fillStyle = theme.redBg;
  ctx.fillRect(p2MonoX, y, monoSize, monoSize);
  ctx.strokeStyle = theme.outerBorder;
  ctx.lineWidth = Math.max(1.5, 3 * s);
  ctx.strokeRect(p2MonoX, y, monoSize, monoSize);

  ctx.fillStyle = theme.redText;
  ctx.font = `800 ${Math.round(22 * s)}px Syne, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(p2.monogram || 'P2', p2MonoX + monoSize / 2, y + monoSize / 2 + 1 * s);

  const p2RightEdge = p2MonoX - 14 * s;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(24 * s)}px Syne, sans-serif`;
  const p2Name = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    p2.displayName || 'Player 2',
    maxCornerTextW,
  );
  ctx.fillText(p2Name, p2RightEdge, y + 4 * s);

  ctx.fillStyle = theme.muted;
  ctx.font = `500 ${Math.round(14 * s)}px "JetBrains Mono", monospace`;
  const p2Handles = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    formatHandlesText(p2),
    maxCornerTextW,
  );
  ctx.fillText(p2Handles, p2RightEdge, y + 34 * s);

  ctx.textAlign = 'left';
  y += 70 * s;
  ctx.fillStyle = theme.border;
  ctx.fillRect(x0, y, w, Math.max(1, 2 * s));
  y += 14 * s;

  // ================= SLOT 2: H2H SCORE & FORMAT SPLIT =================
  const h2hH = 198 * s;
  const boxPad = 18 * s;
  ctx.fillStyle = theme.surface;
  ctx.fillRect(x0, y, w, h2hH);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = Math.max(1, 2 * s);
  ctx.strokeRect(x0, y, w, h2hH);

  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  const h2hEyebrow =
    h2h.totalGames > 0
      ? `DIRECT ${comparison.year} HEAD-TO-HEAD`
      : hasSharedPlatform
        ? `0 DIRECT MATCHES IN ${comparison.year} — VIRTUAL SHOWDOWN`
        : `CROSS-PLATFORM VIRTUAL SHOWDOWN (${comparison.year})`;
  ctx.fillText(
    truncateCanvasText((c) => ctx.measureText(c).width, h2hEyebrow, w * 0.68),
    x0 + boxPad,
    y + 14 * s,
  );

  ctx.textAlign = 'right';
  const h2hBadge =
    h2h.totalGames > 0
      ? `${h2h.totalGames.toLocaleString()} GAMES`
      : hasSharedPlatform
        ? 'VIRTUAL'
        : 'CROSS-PLATFORM';
  ctx.fillText(h2hBadge, x0 + w - boxPad, y + 14 * s);
  ctx.textAlign = 'left';

  const mainScoreStr =
    h2h.totalGames > 0
      ? `${h2h.p1Wins} \u2013 ${h2h.draws} \u2013 ${h2h.p2Wins}`
      : hasSharedPlatform
        ? '0 \u2013 0 \u2013 0'
        : 'VIRTUAL CLASH';
  const scoreFit = fitFontSizeToWidth({
    text: mainScoreStr,
    startFontSize: 54 * s,
    minFontSize: 28 * s,
    maxWidth: w - boxPad * 2,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.fillStyle = theme.text;
  ctx.font = `800 ${Math.round(scoreFit.fontSize)}px Syne, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(scoreFit.text, x0 + w / 2, y + 72 * s);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // Format Split (Bullet / Blitz / Rapid)
  const splitGap = 10 * s;
  const splitInnerW = w - boxPad * 2;
  const splitColW = (splitInnerW - splitGap * 2) / 3;
  const splitY = y + 122 * s;
  const splitH = 60 * s;
  const speedRows: Array<{ label: string; score: string }> = [
    {
      label: 'BULLET',
      score: `${h2h.bySpeed.bullet.p1Wins} \u2013 ${h2h.bySpeed.bullet.draws} \u2013 ${h2h.bySpeed.bullet.p2Wins}`,
    },
    {
      label: 'BLITZ',
      score: `${h2h.bySpeed.blitz.p1Wins} \u2013 ${h2h.bySpeed.blitz.draws} \u2013 ${h2h.bySpeed.blitz.p2Wins}`,
    },
    {
      label: 'RAPID',
      score: `${h2h.bySpeed.rapid.p1Wins} \u2013 ${h2h.bySpeed.rapid.draws} \u2013 ${h2h.bySpeed.rapid.p2Wins}`,
    },
  ];

  speedRows.forEach((row, idx) => {
    const sx = x0 + boxPad + idx * (splitColW + splitGap);
    ctx.fillStyle = theme.bg;
    ctx.fillRect(sx, splitY, splitColW, splitH);
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = Math.max(1, 1.5 * s);
    ctx.strokeRect(sx, splitY, splitColW, splitH);

    ctx.fillStyle = theme.muted;
    ctx.font = `700 ${Math.round(12 * s)}px "JetBrains Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.fillText(row.label, sx + splitColW / 2, splitY + 10 * s);

    ctx.fillStyle = theme.text;
    ctx.font = `800 ${Math.round(18 * s)}px "JetBrains Mono", monospace`;
    const speedScoreText = truncateCanvasText(
      (c) => ctx.measureText(c).width,
      row.score,
      splitColW - 16 * s,
    );
    ctx.fillText(speedScoreText, sx + splitColW / 2, splitY + 30 * s);
  });
  ctx.textAlign = 'left';

  y += h2hH + gap;

  // ================= SLOT 3: 2x2 COMPARISON GRID =================
  const halfW = (w - gap) / 2;
  const tileH = 158 * s;
  const tilePad = 16 * s;
  const tileInnerW = halfW - tilePad * 2;

  const p1Short = p1.monogram || 'P1';
  const p2Short = p2.monogram || 'P2';

  // Row 1 Left: Compatibility % & Chaos %
  ctx.fillStyle = theme.limeBg;
  ctx.fillRect(x0, y, halfW, tileH);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = Math.max(1, 2 * s);
  ctx.strokeRect(x0, y, halfW, tileH);

  ctx.fillStyle = theme.limeText;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('COMPATIBILITY & CHAOS', x0 + tilePad, y + 14 * s);

  const compatFit = fitFontSizeToWidth({
    text: `${compatibility.score}%`,
    startFontSize: 44 * s,
    minFontSize: 24 * s,
    maxWidth: tileInnerW * 0.48,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(compatFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(compatFit.text, x0 + tilePad, y + 40 * s);

  ctx.font = `700 ${Math.round(12 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('COMPAT', x0 + tilePad, y + 90 * s);

  const chaosX = x0 + tilePad + tileInnerW * 0.52;
  const chaosFit = fitFontSizeToWidth({
    text: `${compatibility.chaosScore}%`,
    startFontSize: 44 * s,
    minFontSize: 24 * s,
    maxWidth: tileInnerW * 0.48,
    measureAtSize: (size, candidate) => {
      ctx.font = `800 ${Math.round(size)}px Syne, sans-serif`;
      return ctx.measureText(candidate).width;
    },
  });
  ctx.font = `800 ${Math.round(chaosFit.fontSize)}px Syne, sans-serif`;
  ctx.fillText(chaosFit.text, chaosX, y + 40 * s);

  ctx.font = `700 ${Math.round(12 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('CHAOS', chaosX, y + 90 * s);

  const compatFooter = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `${compatibility.label} • ${comparison.mutualVictims.length} MUTUAL VICTIMS`,
    tileInnerW,
  );
  ctx.fillText(compatFooter, x0 + tilePad, y + tileH - 30 * s);

  // Row 1 Right: Peak ELO & Volume
  const rx = x0 + halfW + gap;
  ctx.fillStyle = theme.lavBg;
  ctx.fillRect(rx, y, halfW, tileH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(rx, y, halfW, tileH);

  ctx.fillStyle = theme.lavText;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('PEAK ELO & VOLUME', rx + tilePad, y + 14 * s);

  ctx.font = `800 ${Math.round(20 * s)}px Syne, sans-serif`;
  const p1EloLine = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `${p1Short}: ${formatPeakEloText(p1)} (${p1.totalGames.toLocaleString()} GM)`,
    tileInnerW,
  );
  ctx.fillText(p1EloLine, rx + tilePad, y + 46 * s);

  const p2EloLine = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `${p2Short}: ${formatPeakEloText(p2)} (${p2.totalGames.toLocaleString()} GM)`,
    tileInnerW,
  );
  ctx.fillText(p2EloLine, rx + tilePad, y + 80 * s);

  ctx.font = `700 ${Math.round(12 * s)}px "JetBrains Mono", monospace`;
  const eloLeaderStr =
    comparison.eloLeader === 'tie'
      ? 'PEAK ELO TIED'
      : `${comparison.eloLeader === 'p1' ? p1.displayName : p2.displayName} +${comparison.eloDiff} ELO`;
  ctx.fillText(
    truncateCanvasText((c) => ctx.measureText(c).width, eloLeaderStr, tileInnerW),
    rx + tilePad,
    y + tileH - 30 * s,
  );

  y += tileH + gap;

  // Row 2 Left: Midnight Tilt
  ctx.fillStyle = theme.redBg;
  ctx.fillRect(x0, y, halfW, tileH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(x0, y, halfW, tileH);

  ctx.fillStyle = theme.redText;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('MIDNIGHT TILT (00-04H)', x0 + tilePad, y + 14 * s);

  ctx.font = `800 ${Math.round(19 * s)}px Syne, sans-serif`;
  const p1MidnightLine = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `${p1Short}: ${formatMidnightRateText(p1)}`,
    tileInnerW,
  );
  ctx.fillText(p1MidnightLine, x0 + tilePad, y + 46 * s);

  const p2MidnightLine = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `${p2Short}: ${formatMidnightRateText(p2)}`,
    tileInnerW,
  );
  ctx.fillText(p2MidnightLine, x0 + tilePad, y + 80 * s);

  ctx.font = `700 ${Math.round(12 * s)}px "JetBrains Mono", monospace`;
  const tiltSummaryStr =
    comparison.tiltLoser === 'none'
      ? '0 MIDNIGHT TILT DAMAGE'
      : comparison.tiltLoser === 'tie'
        ? `TIED TILT (${p1.worstTilt.losses}L MAX)`
        : `${comparison.tiltLoser === 'p1' ? p1.displayName : p2.displayName} TILTS HARDER`;
  ctx.fillText(
    truncateCanvasText((c) => ctx.measureText(c).width, tiltSummaryStr, tileInnerW),
    x0 + tilePad,
    y + tileH - 30 * s,
  );

  // Row 2 Right: Flag Kings
  ctx.fillStyle = theme.amberBg;
  ctx.fillRect(rx, y, halfW, tileH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(rx, y, halfW, tileH);

  ctx.fillStyle = theme.amberText;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('FLAG KINGS', rx + tilePad, y + 14 * s);

  ctx.font = `800 ${Math.round(19 * s)}px Syne, sans-serif`;
  const p1FlagLine = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `${p1Short}: ${p1.flagWins.toLocaleString()} FLAGS (${p1.flagPct}%)`,
    tileInnerW,
  );
  ctx.fillText(p1FlagLine, rx + tilePad, y + 46 * s);

  const p2FlagLine = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    `${p2Short}: ${p2.flagWins.toLocaleString()} FLAGS (${p2.flagPct}%)`,
    tileInnerW,
  );
  ctx.fillText(p2FlagLine, rx + tilePad, y + 80 * s);

  ctx.font = `700 ${Math.round(12 * s)}px "JetBrains Mono", monospace`;
  const flagLeaderStr =
    comparison.flagKing === 'tie'
      ? 'FLAG HONORS TIED'
      : `FLAG KING: ${comparison.flagKing === 'p1' ? p1.displayName : p2.displayName}`;
  ctx.fillText(
    truncateCanvasText((c) => ctx.measureText(c).width, flagLeaderStr, tileInnerW),
    rx + tilePad,
    y + tileH - 30 * s,
  );

  y += tileH + gap;

  // ================= SLOT 4: OPENING CLASH =================
  const openH = 128 * s;
  ctx.fillStyle = theme.surface;
  ctx.fillRect(x0, y, w, openH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(x0, y, w, openH);

  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText('OPENING CLASH', x0 + boxPad, y + 14 * s);

  const sharedOpenLabel =
    compatibility.sharedOpenings.length > 0
      ? `SHARED: ${compatibility.sharedOpenings[0]}`
      : 'NO SHARED TOP OPENING';
  ctx.textAlign = 'right';
  ctx.fillText(
    truncateCanvasText((c) => ctx.measureText(c).width, sharedOpenLabel, w * 0.55),
    x0 + w - boxPad,
    y + 14 * s,
  );
  ctx.textAlign = 'left';

  const openColW = (w - boxPad * 2 - gap) / 2;
  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(12 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(`${p1Short} TOP OPENING`, x0 + boxPad, y + 48 * s);
  ctx.fillText(`${p2Short} TOP OPENING`, x0 + boxPad + openColW + gap, y + 48 * s);

  ctx.fillStyle = theme.text;
  ctx.font = `700 ${Math.round(18 * s)}px Syne, sans-serif`;
  const p1TopOp = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    formatTopOpeningText(p1),
    openColW,
  );
  const p2TopOp = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    formatTopOpeningText(p2),
    openColW,
  );
  ctx.fillText(p1TopOp, x0 + boxPad, y + 72 * s);
  ctx.fillText(p2TopOp, x0 + boxPad + openColW + gap, y + 72 * s);

  y += openH + gap;

  // ================= SLOT 5: OFFICIAL RIVALRY VERDICT =================
  const verdictH = 162 * s;
  ctx.fillStyle = theme.bannerBg;
  ctx.fillRect(x0, y, w, verdictH);
  ctx.strokeStyle = theme.border;
  ctx.strokeRect(x0, y, w, verdictH);

  ctx.fillStyle = getBannerLabelColor(theme);
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'middle';
  const verdictHeaderLabel = 'OFFICIAL RIVALRY VERDICT';
  ctx.fillText(verdictHeaderLabel, x0 + boxPad, y + 28 * s);
  const leftReserved = ctx.measureText(verdictHeaderLabel).width + boxPad;

  const pairingBounds = computeItalicSerifSafeBounds({
    boxX: x0,
    boxWidth: w,
    leftReservedWidth: leftReserved,
    startFontSize: 28 * s,
    minFontSize: 16 * s,
    innerPad: boxPad,
    text: compatibility.label,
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
  ctx.font = `italic 400 ${Math.round(pairingBounds.fontSize)}px "Instrument Serif", serif`;
  ctx.textAlign = 'right';
  ctx.fillText(pairingBounds.text, pairingBounds.safeRight, y + 28 * s);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  ctx.fillStyle = theme.bannerText;
  ctx.font = `500 ${Math.round(17 * s)}px "Space Grotesk", sans-serif`;
  const verdictLines = wrapAndClampCanvasLines(
    (c) => ctx.measureText(c).width,
    comparison.verdict,
    w - boxPad * 2,
    3,
  );
  verdictLines.forEach((line, idx) => {
    ctx.fillText(line, x0 + boxPad, y + 60 * s + idx * 28 * s);
  });

  // ================= SLOT 6: CARD FOOTER =================
  const footerY = offsetY + cardSize - 32 * s;
  ctx.fillStyle = theme.muted;
  ctx.font = `700 ${Math.round(13 * s)}px "JetBrains Mono", monospace`;
  ctx.fillText(`CHESSWRAPPED.COM // ${comparison.year}`, x0, footerY);

  ctx.textAlign = 'right';
  ctx.fillText('RIVALRY FIGHT POSTER', x0 + w, footerY);
  ctx.textAlign = 'left';
}

function drawRivalryStoryFrame916(
  ctx: CanvasRenderingContext2D,
  params: {
    comparison: RivalryComparisonResult;
    theme: ThemeTokens;
    options: ExportRivalryPosterOptions;
  },
): void {
  const { comparison, theme, options } = params;

  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, 1080, 1920);

  // Tall Header (y <= 320)
  ctx.fillStyle = theme.muted;
  ctx.font = '700 20px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('CHESS WRAPPED // RIVALRY FIGHT POSTER', 540, 82);

  ctx.textAlign = 'left';
  const matchupHeadline = `${comparison.p1.displayName || 'Player 1'} vs ${comparison.p2.displayName || 'Player 2'}`;
  const headerBounds = computeItalicSerifSafeBounds({
    boxX: 40,
    boxWidth: 1000,
    leftReservedWidth: 0,
    startFontSize: 72,
    minFontSize: 38,
    innerPad: 32,
    align: 'center',
    text: matchupHeadline,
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
  ctx.fillText(headerBounds.text, 540, 166);

  ctx.fillStyle = theme.text;
  ctx.font = '500 20px "Space Grotesk", sans-serif';
  ctx.textBaseline = 'top';
  const subtitleLines = wrapAndClampCanvasLines(
    (c) => ctx.measureText(c).width,
    `${comparison.compatibility.label} • ${comparison.compatibility.summary}`,
    920,
    2,
  );
  subtitleLines.forEach((line, idx) => {
    ctx.fillText(line, 540, 224 + idx * 28);
  });
  ctx.textAlign = 'left';

  // Centered 1000x1000 Rivalry Fight Card at (40, 340)
  drawRivalryCardOnCanvas(ctx, {
    comparison,
    theme,
    offsetX: 40,
    offsetY: 340,
    cardSize: 1000,
  });

  // Bottom Footer (y in [1400, 1840]) with scannable dark-on-light QR block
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
  ctx.fillText(`2-PLAYER RIVALRY // ${comparison.year} EDITION`, footerLeftX, 1598);

  ctx.font = '500 16px "JetBrains Mono", monospace';
  const clampedUrl = truncateCanvasText(
    (c) => ctx.measureText(c).width,
    options.shareUrl,
    maxFooterTextW,
  );
  ctx.fillText(clampedUrl, footerLeftX, 1636);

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

export async function exportRivalryPosterPng(
  options: ExportRivalryPosterOptions,
): Promise<ExportPngResult> {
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

  if (options.ratio === '1:1') {
    drawRivalryCardOnCanvas(ctx, {
      comparison: options.comparison,
      theme,
      offsetX: 0,
      offsetY: 0,
      cardSize: 1080,
    });
  } else {
    drawRivalryStoryFrame916(ctx, {
      comparison: options.comparison,
      theme,
      options,
    });
  }

  const blob = await canvasToPngBlob(canvas);
  const filename = generateRivalryExportFilename(
    options.comparison.p1.displayName,
    options.comparison.p2.displayName,
    options.comparison.year,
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
