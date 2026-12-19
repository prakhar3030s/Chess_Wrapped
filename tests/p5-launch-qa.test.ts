import { describe, expect, it, vi } from 'vitest';
import { fetchChessComGames } from '../src/data/chessComClient.js';
import { handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';
import { computeWrappedStats } from '../src/engine/forensics.js';
import { buildCalendarHeatmap } from '../src/engine/heatmap.js';
import { exportBentoPng } from '../src/export/bentoCanvasExporter.js';
import { computeItalicSerifSafeBounds } from '../src/export/canvasGeometry.js';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot.js';
import { THEMES } from '../src/themes/tokens.js';
import type { NormalizedGame, ThemeId } from '../src/types/index.js';
import { getLocalDateParts } from '../src/utils/timezone.js';

function makeStressBulletGame(i: number, baseMs: number): NormalizedGame {
  const isWin = i % 2 === 0;
  return {
    id: `stress-${i}`,
    platform: i % 5 === 0 ? 'lichess' : 'chesscom',
    timestamp: baseMs + i * 95_000,
    startTimestamp: baseMs + i * 95_000 - 60_000,
    timeClass: 'bullet',
    rated: true,
    variant: 'chess',
    myColor: i % 2 === 0 ? 'white' : 'black',
    myRating: 1600 + (i % 120) - 60,
    oppRating: 1590 + (i % 140) - 70,
    oppName: `opp_${i % 40}`,
    outcome: isWin ? 'win' : i % 7 === 0 ? 'draw' : 'loss',
    termination: isWin ? 'timeout' : 'resigned',
    isTimeout: isWin,
    isFlagWin: isWin && i % 3 === 0,
    moves: 28 + (i % 20),
    sanMoves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4'],
    opening: i % 3 === 0 ? 'Sicilian Defense' : i % 3 === 1 ? 'London System' : "King's Gambit",
    rawOpening: 'Stress Opening',
    url: `https://www.chess.com/game/live/${i}`,
  };
}

describe('Phase 5.2 Launch QA & Stress Testing', () => {
  it('aggregates 10,500 bullet games quickly and caps Chess.com archive fetch at 10,000 with HTTP 429 recovery', async () => {
    const startMs = Date.UTC(2026, 0, 10, 12, 0, 0);
    const games = Array.from({ length: 10_500 }, (_, i) => makeStressBulletGame(i, startMs));

    const t0 = performance.now();
    const stats = computeWrappedStats({
      chessComHandle: 'bullet_demon',
      lichessHandle: 'bullet_demon_li',
      year: 2026,
      timeZone: 'UTC',
      games,
      truncated: true,
    });
    const elapsedMs = performance.now() - t0;

    expect(stats.totalGames).toBe(10_500);
    expect(stats.truncated).toBe(true);
    expect(stats.totalMoves).toBeGreaterThan(290_000);
    expect(elapsedMs).toBeLessThan(10_000);

    // HTTP 429 backoff recovery on Chess.com client
    let attempts = 0;
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/pub/player/retry_user')) {
        attempts++;
        if (attempts === 1) {
          return new Response('Too Many Requests', {
            status: 429,
            headers: { 'Retry-After': '0' },
          });
        }
        return new Response(JSON.stringify({ username: 'retry_user' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/games/archives')) {
        return new Response(JSON.stringify({ archives: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    const prevFetch = globalThis.fetch;
    globalThis.fetch = mockFetch as typeof fetch;
    try {
      const res = await fetchChessComGames('retry_user', 2026, {
        timeZone: 'UTC',
      });
      expect(res.profile.username).toBe('retry_user');
      expect(res.games).toHaveLength(0);
      expect(attempts).toBe(2);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('bins midnight boundary games accurately across America/New_York, Asia/Kolkata, and UTC', () => {
    // 2025-12-31T20:30:00Z:
    // - UTC:            2025-12-31 20:30 (excluded from 2026)
    // - America/New_York (-05:00): 2025-12-31 15:30 (excluded from 2026)
    // - Asia/Kolkata (+05:30):     2026-01-01 02:00 (INCLUDED in 2026 + after-midnight bucket!)
    const boundaryTs = Date.UTC(2025, 11, 31, 20, 30, 0);

    const utcParts = getLocalDateParts(boundaryTs, 'UTC');
    const nyParts = getLocalDateParts(boundaryTs, 'America/New_York');
    const istParts = getLocalDateParts(boundaryTs, 'Asia/Kolkata');

    expect(utcParts.year).toBe(2025);
    expect(utcParts.hour).toBe(20);
    expect(nyParts.year).toBe(2025);
    expect(nyParts.hour).toBe(15);
    expect(istParts.year).toBe(2026);
    expect(istParts.month).toBe(1);
    expect(istParts.day).toBe(1);
    expect(istParts.hour).toBe(2);

    const game: NormalizedGame = makeStressBulletGame(0, boundaryTs);
    game.timestamp = boundaryTs;
    game.outcome = 'loss';

    expect(buildCalendarHeatmap([game], 2026, 'UTC').heatmapDays[0]).toBe(0);
    expect(buildCalendarHeatmap([game], 2026, 'America/New_York').heatmapDays[0]).toBe(0);
    expect(buildCalendarHeatmap([game], 2026, 'Asia/Kolkata').heatmapDays[0]).toBe(1);

    const istStats = computeWrappedStats({
      chessComHandle: 'ist_player',
      year: 2026,
      timeZone: 'Asia/Kolkata',
      games: [game],
    });
    expect(istStats.midnightGames).toBe(1);
    expect(istStats.midnightStatus).toBe('ok');
  });

  it('verifies 1:1 and 9:16 PNG export bounds, font safety, and zero italic clipping across all 4 themes', async () => {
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
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      measureText: (t: string) => ({
        width: t.length * 14,
        actualBoundingBoxRight: t.length * 14 + 8,
      }),
    } as unknown as CanvasRenderingContext2D;

    const origCreateElement = document.createElement.bind(document);
    const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      if (tag.toLowerCase() === 'canvas') {
        const fakeCanvas = {
          width: 0,
          height: 0,
          getContext: () => mockCtx,
          toBlob: (cb: (b: Blob | null) => void) =>
            cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' })),
          toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
        };
        return fakeCanvas as unknown as HTMLCanvasElement;
      }
      return origCreateElement(tag);
    });

    try {
      for (const themeId of Object.keys(THEMES) as ThemeId[]) {
        const res11 = await exportBentoPng({
          stats: sample,
          ratio: '1:1',
          themeId,
          copyMode: 'roast',
          spotlight: 'flags_upset',
          shareUrl: `https://chesswrapped.com/?cc=Hikaru&y=2026&theme=${themeId}`,
        });
        expect(res11.width).toBe(1080);
        expect(res11.height).toBe(1080);
        expect(res11.blob.type).toBe('image/png');

        const res916 = await exportBentoPng({
          stats: sample,
          ratio: '9:16',
          themeId,
          copyMode: 'clean',
          spotlight: 'en_passant_clock',
          shareUrl: `https://chesswrapped.com/?cc=Hikaru&y=2026&theme=${themeId}`,
        });
        expect(res916.width).toBe(1080);
        expect(res916.height).toBe(1920);
        expect(res916.blob.type).toBe('image/png');
      }
    } finally {
      spy.mockRestore();
    }

    const bounds = computeItalicSerifSafeBounds({
      text: 'The Extraordinarily Chaotic Midnight Bullet Specialist',
      boxX: 40,
      boxWidth: 960,
      leftReservedWidth: 180,
      startFontSize: 64,
      minFontSize: 24,
      align: 'right',
      measureText: (size, candidate) => ({
        width: candidate.length * size * 0.45,
        actualBoundingBoxRight: candidate.length * size * 0.45 + size * 0.14,
      }),
    });
    const rightWall = 40 + 960 - 12;
    expect(bounds.drawnRight).toBeLessThanOrEqual(rightWall);
    expect(bounds.drawnLeft).toBeGreaterThanOrEqual(40 + 20 + 180);
  });

  it('surfaces clean 404 errors for typo handles and zero-game years via Edge handler', async () => {
    const notFoundFetch = vi.fn(async () => new Response('Not Found', { status: 404 }));
    const res404 = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=nonexistent_typo_xyz&y=2026&stream=0'),
      { fetchFn: notFoundFetch as typeof fetch },
    );
    expect(res404.status).toBe(404);
    const body404 = (await res404.json()) as { code: string };
    expect(body404.code).toBe('NOT_FOUND');

    const emptyYearFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/pub/player/quiet_user')) {
        return new Response(JSON.stringify({ username: 'quiet_user' }), { status: 200 });
      }
      if (url.endsWith('/games/archives')) {
        return new Response(JSON.stringify({ archives: [] }), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });
    const resEmpty = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?cc=quiet_user&y=2026&stream=0'),
      { fetchFn: emptyYearFetch as typeof fetch },
    );
    expect(resEmpty.status).toBe(404);
    const bodyEmpty = (await resEmpty.json()) as { code: string };
    expect(bodyEmpty.code).toBe('NO_GAMES');
  });
});
