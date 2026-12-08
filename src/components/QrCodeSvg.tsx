import { generateQrMatrix } from '../utils/qrCode.js';

export interface QrCodeSvgProps {
  url: string;
  fgColor: string;
  bgColor: string;
  size?: number;
  label?: string;
  testId?: string;
}

export function QrCodeSvg({ url, fgColor, bgColor, size = 64, label, testId }: QrCodeSvgProps) {
  const matrix = generateQrMatrix(url);
  const { totalSize, modules, quietZone } = matrix;

  const segments: string[] = [];
  for (let row = 0; row < modules.length; row++) {
    const rowCells = modules[row];
    let col = 0;
    while (col < rowCells.length) {
      if (!rowCells[col]) {
        col++;
        continue;
      }
      const startCol = col;
      while (col < rowCells.length && rowCells[col]) {
        col++;
      }
      const runLength = col - startCol;
      segments.push(`M${startCol + quietZone} ${row + quietZone}h${runLength}v1h-${runLength}z`);
    }
  }

  return (
    <svg
      role="img"
      aria-label={label ?? `QR code for ${matrix.url}`}
      viewBox={`0 0 ${totalSize} ${totalSize}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
      data-testid={testId}
      data-qr-size={matrix.size}
      data-qr-url={matrix.url}
    >
      <rect width={totalSize} height={totalSize} fill={bgColor} />
      <path d={segments.join('')} fill={fgColor} />
    </svg>
  );
}
