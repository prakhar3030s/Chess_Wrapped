import QRCode from 'qrcode';
import type { ThemeTokens } from '../types';

export interface QrMatrixResult {
  url: string;
  size: number;
  quietZone: number;
  totalSize: number;
  modules: boolean[][];
}

export interface QrThemeColors {
  fgColor: string;
  bgColor: string;
}

export function generateQrMatrix(url: string, quietZone = 2): QrMatrixResult {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  const targetUrl = trimmed || 'https://chesswrapped.com';
  const qz = Number.isFinite(quietZone) ? Math.max(0, Math.floor(quietZone)) : 2;

  const qr = QRCode.create(targetUrl, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const modules: boolean[][] = [];

  for (let row = 0; row < size; row++) {
    const rowValues: boolean[] = [];
    for (let col = 0; col < size; col++) {
      rowValues.push(Boolean(qr.modules.get(row, col)));
    }
    modules.push(rowValues);
  }

  return {
    url: targetUrl,
    size,
    quietZone: qz,
    totalSize: size + qz * 2,
    modules,
  };
}

export function getQrThemeColors(theme: ThemeTokens): QrThemeColors {
  if (theme.id === 'editorial') {
    return {
      bgColor: theme.bg,
      fgColor: theme.text,
    };
  }
  if (theme.id === 'hot-poster' || theme.id === 'emerald-poster' || theme.id === 'cobalt-lime') {
    return {
      bgColor: '#FFFFFF',
      fgColor: '#0A0A0A',
    };
  }
  return {
    bgColor: theme.text,
    fgColor: theme.bg,
  };
}
