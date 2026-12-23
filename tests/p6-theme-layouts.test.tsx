import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BentoCard } from '../src/components/BentoCard.js';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot.js';
import { buildOgCardModel, renderOgCardSvg } from '../src/edge/ogCard.js';
import { handleOgEdgeRequest } from '../src/edge/ogHandler.js';
import { exportBentoPng } from '../src/export/bentoCanvasExporter.js';
import {
  getContrastRatio,
  verifyAllThemesContrast,
  verifyThemeContrast,
} from '../src/themes/contrast.js';
import { THEME_ORDER, THEMES } from '../src/themes/tokens.js';
import type { ThemeId } from '../src/types/index.js';
import { derivePeakMoments } from '../src/utils/bentoCopy.js';
import { getQrThemeColors } from '../src/utils/qrCode.js';
import { parseWrappedSearchParams } from '../src/utils/urlParams.js';

const NEW_THEME_IDS: readonly ThemeId[] = [
  'pop-bento',
  'terminal-emerald',
  'hot-poster',
  'cobalt-lime',
  'carbon-glass',
  'emerald-poster',
];

describe('theme.md — 6 New Bento Card Themes', () => {
  it('defines exact layout archetypes and passes WCAG AA contrast for all 6 new themes', () => {
    expect(THEMES['pop-bento'].layoutArchetype).toBe('pop-bento');
    expect(THEMES['terminal-emerald'].layoutArchetype).toBe('hero-grid');
    expect(THEMES['cobalt-lime'].layoutArchetype).toBe('hero-grid');
    expect(THEMES['hot-poster'].layoutArchetype).toBe('editorial-poster');
    expect(THEMES['emerald-poster'].layoutArchetype).toBe('editorial-poster');
    expect(THEMES['carbon-glass'].layoutArchetype).toBe('carbon-glass');

    const allReports = verifyAllThemesContrast();
    expect(allReports).toHaveLength(THEME_ORDER.length);
    for (const report of allReports) {
      expect(
        report.passesAll,
        `Theme ${report.themeId} failed pairs: ${report.pairs
          .filter((p) => !p.passes)
          .map((p) => `${p.pairName}=${p.ratio}`)
          .join(', ')}`,
      ).toBe(true);
    }

    for (const id of NEW_THEME_IDS) {
      const report = verifyThemeContrast(THEMES[id]);
      expect(
        report.passesAll,
        `Theme ${id} failed pairs: ${report.pairs
          .filter((p) => !p.passes)
          .map((p) => `${p.pairName}=${p.ratio}`)
          .join(', ')}`,
      ).toBe(true);

      const qrColors = getQrThemeColors(THEMES[id]);
      expect(getContrastRatio(qrColors.fgColor, qrColors.bgColor)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('derives bestMonth, bestDay, and longestStreakDays accurately from stats', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;
    const peaks = derivePeakMoments(sample);
    expect(peaks.bestMonth).not.toBe('—');
    expect(peaks.bestDay).not.toBe('—');
    expect(peaks.longestStreakDays).toBeGreaterThan(0);

    const emptyPeaks = derivePeakMoments({
      ...sample,
      totalGames: 0,
      monthlyCounts: new Array(12).fill(0),
      heatmapMatrix: new Array(371).fill(0),
    });
    expect(emptyPeaks.bestMonth).toBe('—');
    expect(emptyPeaks.bestDay).toBe('—');
    expect(emptyPeaks.longestStreakDays).toBe(0);
  });

  it('renders the distinct layout archetype DOM for each of the 6 new themes', () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;
    for (const id of NEW_THEME_IDS) {
      const { unmount } = render(
        <BentoCard stats={sample} themeId={id} copyMode="roast" spotlight="flags_upset" />,
      );
      const card = screen.getByTestId('bento-summary-card');
      expect(card.getAttribute('data-layout')).toBe(THEMES[id].layoutArchetype);
      expect(screen.getByTestId('bento-spotlight-tile')).toBeInTheDocument();
      expect(screen.getByTestId('bento-editorial-banner')).toBeInTheDocument();
      unmount();
    }
  });

  it('PopBentoCard keeps winRate visible in Clean mode, renders 0 filled pips on 0-day streak, and adds heatmap tooltips', () => {
    const sample = {
      ...structuredClone(LEGENDS_SNAPSHOT.legends[0].stats),
      winRate: 63,
      heatmapMatrix: new Array(371).fill(0),
    };

    render(
      <BentoCard stats={sample} themeId="pop-bento" copyMode="clean" spotlight="flags_upset" />,
    );
    const card = screen.getByTestId('bento-summary-card');
    expect(card).toHaveTextContent('63%');
    expect(card).toHaveTextContent('Best streak: 0 days');

    const pipsContainer = screen.getByTestId('pop-streak-pips');
    const filledPips = pipsContainer.querySelectorAll('[data-filled="true"]');
    expect(filledPips).toHaveLength(0);

    const firstCell = screen.getByTestId('bento-heatmap-cell-0');
    expect(firstCell).toHaveAttribute('title', '0 games');
  });

  it('exports 1:1 and 9:16 PNGs cleanly for all 6 new themes and accepts them in URL/OG', async () => {
    const sample = LEGENDS_SNAPSHOT.legends[0].stats;
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
      globalAlpha: 1,
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      measureText: (t: string) => ({
        width: t.length * 12,
        actualBoundingBoxRight: t.length * 12 + 4,
      }),
    } as unknown as CanvasRenderingContext2D;

    const origCreateElement = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag.toLowerCase() === 'canvas') {
        return {
          width: 0,
          height: 0,
          getContext: () => mockCtx,
          toBlob: (cb: (b: Blob | null) => void) =>
            cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
          toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
        } as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tag);
    });

    try {
      for (const id of NEW_THEME_IDS) {
        expect(parseWrappedSearchParams(`?cc=Hikaru&y=2026&theme=${id}`).theme).toBe(id);

        const ogModel = buildOgCardModel({ stats: sample, themeId: id, year: 2026 });
        expect(ogModel.theme.bg).toBe(THEMES[id].bg);
        expect(renderOgCardSvg({ stats: sample, themeId: id, year: 2026 })).toContain(
          THEMES[id].bg,
        );

        const ogRes = await handleOgEdgeRequest(
          new Request(`https://chesswrapped.com/api/og?cc=Hikaru&y=2026&theme=${id}`),
          { rateLimit: false },
        );
        expect(ogRes.status).toBe(200);
        expect(ogRes.headers.get('Content-Type')).toBe('image/png');
        const ogBytes = new Uint8Array(await ogRes.arrayBuffer());
        expect(Array.from(ogBytes.subarray(0, 8))).toEqual([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        ]);
        const ogView = new DataView(ogBytes.buffer, ogBytes.byteOffset, ogBytes.byteLength);
        expect(ogView.getUint32(16, false)).toBe(1200);
        expect(ogView.getUint32(20, false)).toBe(630);

        const res11 = await exportBentoPng({
          stats: sample,
          ratio: '1:1',
          themeId: id,
          copyMode: 'roast',
          spotlight: 'flags_upset',
          shareUrl: `https://chesswrapped.com/?cc=Hikaru&y=2026&theme=${id}`,
        });
        expect(res11.width).toBe(1080);
        expect(res11.height).toBe(1080);

        const res916 = await exportBentoPng({
          stats: sample,
          ratio: '9:16',
          themeId: id,
          copyMode: 'clean',
          spotlight: 'color_split',
          shareUrl: `https://chesswrapped.com/?cc=Hikaru&y=2026&theme=${id}`,
        });
        expect(res916.width).toBe(1080);
        expect(res916.height).toBe(1920);
      }
    } finally {
      spy.mockRestore();
    }
  });
});
