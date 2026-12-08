export function truncateCanvasText(
  measureFn: (text: string) => number,
  text: string,
  maxWidth: number,
): string {
  if (!text) return '';
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return '';
  if (measureFn(text) <= maxWidth) return text;

  const ellipsis = '…';
  if (measureFn(ellipsis) > maxWidth) return '';

  let lo = 0;
  let hi = text.length;
  let best = ellipsis;

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const prefix = text.slice(0, mid).trimEnd();
    const candidate = `${prefix}${ellipsis}`;
    if (measureFn(candidate) <= maxWidth) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  return best;
}

export function wrapAndClampCanvasLines(
  measureFn: (text: string) => number,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  if (maxLines <= 0 || !Number.isFinite(maxWidth) || maxWidth <= 0) return [];
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = '';
  let idx = 0;

  while (idx < words.length) {
    if (lines.length === maxLines - 1) {
      const rest = words.slice(idx).join(' ');
      const combined = current ? `${current} ${rest}` : rest;
      lines.push(truncateCanvasText(measureFn, combined, maxWidth));
      current = '';
      break;
    }

    const word = words[idx];
    const candidate = current ? `${current} ${word}` : word;

    if (measureFn(candidate) <= maxWidth) {
      current = candidate;
      idx++;
    } else if (current) {
      lines.push(current);
      current = '';
    } else {
      lines.push(truncateCanvasText(measureFn, word, maxWidth));
      idx++;
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }

  return lines;
}

export function fitFontSizeToWidth(params: {
  text: string;
  startFontSize: number;
  minFontSize: number;
  maxWidth: number;
  measureAtSize: (size: number, candidate: string) => number;
  step?: number;
}): { fontSize: number; text: string } {
  const step = params.step && params.step > 0 ? params.step : 1;
  const min = Math.min(params.minFontSize, params.startFontSize);
  const start = Math.max(params.minFontSize, params.startFontSize);

  for (let size = start; size >= min; size -= step) {
    if (params.measureAtSize(size, params.text) <= params.maxWidth) {
      return { fontSize: size, text: params.text };
    }
  }

  if (params.measureAtSize(min, params.text) <= params.maxWidth) {
    return { fontSize: min, text: params.text };
  }

  const clamped = truncateCanvasText(
    (candidate) => params.measureAtSize(min, candidate),
    params.text,
    params.maxWidth,
  );

  return { fontSize: min, text: clamped };
}

export interface ItalicSerifMetrics {
  width: number;
  actualBoundingBoxRight?: number;
}

export interface ItalicSerifSafeBounds {
  fontSize: number;
  text: string;
  drawnLeft: number;
  drawnRight: number;
  safeRight: number;
}

export function computeItalicSerifSafeBounds(params: {
  boxX: number;
  boxWidth: number;
  leftReservedWidth: number;
  startFontSize: number;
  minFontSize: number;
  innerPad?: number;
  align?: 'right' | 'center';
  text: string;
  measureText: (fontSize: number, candidate: string) => ItalicSerifMetrics;
}): ItalicSerifSafeBounds {
  const innerPad = Math.max(0, params.innerPad ?? 20);
  const align = params.align ?? 'right';
  const rightWall = params.boxX + params.boxWidth - 12;
  const minLeft = params.boxX + innerPad + Math.max(0, params.leftReservedWidth);
  const min = Math.min(params.minFontSize, params.startFontSize);
  const start = Math.max(params.minFontSize, params.startFontSize);
  const centerX = params.boxX + params.boxWidth / 2;

  const evaluateCandidate = (fontSize: number, candidate: string) => {
    const metrics = params.measureText(fontSize, candidate);
    const width = Math.max(0, metrics.width);
    const totalExtent = Math.max(width, metrics.actualBoundingBoxRight ?? width);
    const overhang = Math.max(0, totalExtent - width);
    const italicOverhangPad = Math.max(12, Math.ceil(fontSize * 0.18));

    if (align === 'center') {
      const safeRightEdge = Math.min(
        params.boxX + params.boxWidth - innerPad - italicOverhangPad,
        rightWall - overhang,
      );
      const drawnLeft = centerX - width / 2;
      const drawnRight = centerX + width / 2 + overhang;
      const fits =
        drawnLeft >= minLeft && centerX + width / 2 <= safeRightEdge && drawnRight <= rightWall;
      return {
        width,
        totalExtent,
        overhang,
        italicOverhangPad,
        safeRight: safeRightEdge,
        drawnLeft,
        drawnRight,
        fits,
      };
    }

    const safeRight = Math.min(
      params.boxX + params.boxWidth - innerPad - italicOverhangPad,
      rightWall - overhang,
    );
    const drawnLeft = safeRight - width;
    const drawnRight = safeRight + overhang;
    const fits = drawnLeft >= minLeft && drawnRight <= rightWall;
    return {
      width,
      totalExtent,
      overhang,
      italicOverhangPad,
      safeRight,
      drawnLeft,
      drawnRight,
      fits,
    };
  };

  for (let size = start; size >= min; size -= 1) {
    const evalRes = evaluateCandidate(size, params.text);
    if (evalRes.fits) {
      return {
        fontSize: size,
        text: params.text,
        drawnLeft: evalRes.drawnLeft,
        drawnRight: evalRes.drawnRight,
        safeRight: evalRes.safeRight,
      };
    }
  }

  const minCheck = evaluateCandidate(min, params.text);
  if (minCheck.fits) {
    return {
      fontSize: min,
      text: params.text,
      drawnLeft: minCheck.drawnLeft,
      drawnRight: minCheck.drawnRight,
      safeRight: minCheck.safeRight,
    };
  }

  const basePadAtMin = Math.max(12, Math.ceil(min * 0.18));

  if (align === 'center') {
    const maxHalfLeft = Math.max(0, centerX - minLeft);
    const maxHalfRightInner = Math.max(
      0,
      params.boxX + params.boxWidth - innerPad - basePadAtMin - centerX,
    );
    const maxHalfRightWall = Math.max(0, rightWall - centerX);
    const maxHalfAllowed = Math.min(maxHalfLeft, maxHalfRightInner, maxHalfRightWall);

    const clampedText = truncateCanvasText(
      (candidate) => {
        const m = params.measureText(min, candidate);
        const w = Math.max(0, m.width);
        const extent = Math.max(w, m.actualBoundingBoxRight ?? w);
        const overhang = Math.max(0, extent - w);
        return w / 2 + overhang;
      },
      params.text,
      maxHalfAllowed,
    );

    const finalEval = evaluateCandidate(min, clampedText);
    return {
      fontSize: min,
      text: clampedText,
      drawnLeft: Math.max(minLeft, finalEval.drawnLeft),
      drawnRight: Math.min(rightWall, finalEval.drawnRight),
      safeRight: finalEval.safeRight,
    };
  }

  const maxAllowedSpan = Math.max(0, params.boxX + params.boxWidth - minLeft);

  const clampedText = truncateCanvasText(
    (candidate) => {
      const m = params.measureText(min, candidate);
      const w = Math.max(0, m.width);
      const extent = Math.max(w, m.actualBoundingBoxRight ?? w);
      return Math.max(w + innerPad + basePadAtMin, extent + 12);
    },
    params.text,
    maxAllowedSpan,
  );

  const finalEval = evaluateCandidate(min, clampedText);
  return {
    fontSize: min,
    text: clampedText,
    drawnLeft: Math.max(minLeft, finalEval.drawnLeft),
    drawnRight: Math.min(rightWall, finalEval.drawnRight),
    safeRight: Math.min(rightWall - finalEval.overhang, finalEval.safeRight),
  };
}
