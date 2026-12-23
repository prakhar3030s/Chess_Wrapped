import type { ThemeTokens } from '../types/index.js';
import { buildAvatarProxyUrl } from '../utils/edgeClient.js';
import { generateQrMatrix, getQrThemeColors } from '../utils/qrCode.js';

export function dataUrlToPngBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  if (typeof atob !== 'function') {
    throw new Error('Base64 decoding is unavailable in this environment.');
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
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

export interface DrawQrCodeParams {
  url: string;
  theme: ThemeTokens;
  x: number;
  y: number;
  size: number;
  quietZone?: number;
}

export function drawQrCodeOnCanvas(ctx: CanvasRenderingContext2D, params: DrawQrCodeParams): void {
  const { url, theme, x, y, size, quietZone = 3 } = params;
  const qr = generateQrMatrix(url, quietZone);
  const qrColors = getQrThemeColors(theme);
  const modulePx = Math.max(1, Math.floor(size / qr.totalSize));
  const qrDrawSize = qr.totalSize * modulePx;
  const originX = x + Math.floor((size - qrDrawSize) / 2);
  const originY = y + Math.floor((size - qrDrawSize) / 2);

  ctx.fillStyle = qrColors.bgColor;
  ctx.fillRect(x, y, size, size);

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
  ctx.strokeRect(x, y, size, size);
}

export function loadExportAvatarImage(
  avatarUrl?: string | null,
  timeoutMs = 2500,
): Promise<HTMLImageElement | null> {
  const trimmed = typeof avatarUrl === 'string' ? avatarUrl.trim() : '';
  if (!trimmed || typeof document === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve(null);
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.resolve(null);
  }

  if (
    typeof window !== 'undefined' &&
    window.location?.protocol &&
    !/^https?:$/i.test(window.location.protocol)
  ) {
    return Promise.resolve(null);
  }

  let src: string;
  if (trimmed.startsWith('/avatars/')) {
    src = trimmed;
  } else if (/^https:\/\//i.test(trimmed)) {
    src = buildAvatarProxyUrl(trimmed);
  } else {
    return Promise.resolve(null);
  }

  let img: HTMLImageElement;
  try {
    img = new Image();
  } catch {
    return Promise.resolve(null);
  }

  const isJsdom = typeof navigator !== 'undefined' && /\bjsdom\b/i.test(navigator.userAgent ?? '');
  const isMockedImage =
    typeof (Image as unknown as { mock?: unknown }).mock === 'object' ||
    typeof HTMLElement === 'undefined' ||
    !(img instanceof HTMLElement);
  if (isJsdom && !isMockedImage) {
    return Promise.resolve(null);
  }

  return new Promise<HTMLImageElement | null>((resolve) => {
    let settled = false;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };

    const clampedTimeout = Number.isFinite(timeoutMs) ? Math.max(0, timeoutMs) : 2500;
    timerId = setTimeout(() => finish(null), clampedTimeout);

    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      finish(w > 0 && h > 0 ? img : null);
    };
    img.onerror = () => finish(null);

    try {
      img.crossOrigin = 'anonymous';
      img.src = src;
      if (img.complete) {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (w > 0 && h > 0) {
          finish(img);
        }
      }
    } catch {
      finish(null);
    }
  });
}

export function drawClippedAvatarImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  radius: number,
  shape: 'rounded-square' | 'circle' = 'rounded-square',
): boolean {
  if (typeof ctx.drawImage !== 'function') {
    return false;
  }

  const hasClip =
    typeof ctx.save === 'function' &&
    typeof ctx.restore === 'function' &&
    typeof ctx.beginPath === 'function' &&
    typeof ctx.clip === 'function';

  if (hasClip) {
    ctx.save();
    ctx.beginPath();
    if (shape === 'circle' && typeof ctx.arc === 'function') {
      ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    } else if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(x, y, size, size, Math.min(radius, size / 2));
    } else if (typeof ctx.rect === 'function') {
      ctx.rect(x, y, size, size);
    }
    ctx.clip();
  }

  const iw = img.naturalWidth || img.width || size;
  const ih = img.naturalHeight || img.height || size;
  if (iw > 0 && ih > 0) {
    const scale = Math.max(size / iw, size / ih);
    const dw = iw * scale;
    const dh = ih * scale;
    const dx = x + (size - dw) / 2;
    const dy = y + (size - dh) / 2;
    ctx.drawImage(img, dx, dy, dw, dh);
  } else {
    ctx.drawImage(img, x, y, size, size);
  }

  if (hasClip) {
    ctx.restore();
  }

  return true;
}
