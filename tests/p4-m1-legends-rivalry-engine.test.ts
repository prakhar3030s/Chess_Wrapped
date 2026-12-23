import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LEGEND_CANDIDATE_MATRIX,
  buildLegendAvatarSvg,
  buildOfflineVerifiedLegendsSnapshot,
  fetchAndAggregateLegend,
  prebakeLegendsSnapshot,
  verifyLegendHandles,
} from '../src/data/legendsPrebake';
import { LEGENDS_SNAPSHOT } from '../src/data/legendsSnapshot';
import {
  SAMPLE_LEGENDS,
  SAMPLE_LEGEND_OPPONENTS,
  getLegendOpponents,
  getSampleLegendById,
} from '../src/data/sampleLegends';
import {
  computeCompatibilityScore,
  computeDirectHeadToHead,
  computeRivalryComparison,
} from '../src/engine/rivalry';
import type {
  ChessWrappedStats,
  LegendId,
  LegendsSnapshotFile,
  OpponentRecord,
  RivalryPlayerData,
} from '../src/types';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeNdjsonResponse(lines: unknown[], status = 200): Response {
  const payload = lines.map((line) => JSON.stringify(line)).join('\n');
  return new Response(payload, {
    status,
    headers: { 'Content-Type': 'application/x-ndjson' },
  });
}

function makeSampleChessComGame(whiteUser: string, blackUser: string, endSec: number) {
  return {
    url: `https://www.chess.com/game/live/${endSec}`,
    pgn: `[Event "Live Chess"]\n[UTCDate "2026.05.10"]\n[UTCTime "14:00:00"]\n[ECO "C50"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 1-0`,
    time_control: '180+0',
    end_time: endSec,
    rated: true,
    time_class: 'blitz',
    rules: 'chess',
    eco: 'https://www.chess.com/openings/Italian-Game',
    white: { username: whiteUser, rating: 2800, result: 'win' },
    black: { username: blackUser, rating: 2750, result: 'resigned' },
  };
}

function makeSampleLichessGame(whiteUser: string, blackUser: string, createdAtMs: number) {
  return {
    id: `li_${createdAtMs}`,
    rated: true,
    variant: 'standard',
    speed: 'blitz',
    createdAt: createdAtMs,
    lastMoveAt: createdAtMs + 120_000,
    status: 'mate',
    winner: 'white' as const,
    players: {
      white: { user: { id: whiteUser.toLowerCase(), name: whiteUser }, rating: 2810 },
      black: { user: { id: blackUser.toLowerCase(), name: blackUser }, rating: 2740 },
    },
    opening: { eco: 'C50', name: 'Italian Game: Giuoco Piano' },
    moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5',
    clock: { initial: 180, increment: 0 },
  };
}

function makeOpponent(
  oppName: string,
  platform: 'chesscom' | 'lichess',
  wins: number,
  draws: number,
  losses: number,
): OpponentRecord {
  const games = wins + draws + losses;
  return {
    oppName,
    oppLower: oppName.toLowerCase(),
    platform,
    games,
    wins,
    draws,
    losses,
    scorePct: games > 0 ? Number((((wins + 0.5 * draws) / games) * 100).toFixed(1)) : 0,
    bySpeed: {
      bullet: { w: 0, d: 0, l: 0 },
      blitz: { w: wins, d: draws, l: losses },
      rapid: { w: 0, d: 0, l: 0 },
      daily: { w: 0, d: 0, l: 0 },
    },
    lastTimestamp: Date.UTC(2026, 5, 1),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Phase 4 M1: Verified Legends Pre-Bake Pipeline & Static Snapshot', () => {
  it('substitutes inactive/404/zero-game candidate handles using lightweight probing', async () => {
    const fetchUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchUrls.push(url);

      // Eric Rosen: IMRosen returns 404 on Chess.com, substitutes EricRosen (200 + 2026 game)
      if (url === 'https://api.chess.com/pub/player/imrosen') {
        return makeJsonResponse({ message: 'Not Found' }, 404);
      }
      if (url === 'https://api.chess.com/pub/player/ericrosen') {
        return makeJsonResponse({ username: 'EricRosen', title: 'IM' });
      }
      if (url === 'https://api.chess.com/pub/player/ericrosen/games/archives') {
        return makeJsonResponse({
          archives: ['https://api.chess.com/pub/player/ericrosen/games/2026/05'],
        });
      }
      if (url === 'https://api.chess.com/pub/player/ericrosen/games/2026/05') {
        return makeJsonResponse({
          games: [
            makeSampleChessComGame(
              'EricRosen',
              'OpponentA',
              Math.floor(Date.UTC(2026, 4, 10) / 1000),
            ),
            makeSampleChessComGame(
              'EricRosen',
              'OpponentB',
              Math.floor(Date.UTC(2026, 4, 11) / 1000),
            ),
          ],
        });
      }

      // Lichess EricRosen has 2026 game
      if (url === 'https://lichess.org/api/user/EricRosen') {
        return makeJsonResponse({ id: 'ericrosen', username: 'EricRosen', title: 'IM' });
      }
      if (url.startsWith('https://lichess.org/api/games/user/EricRosen')) {
        return makeNdjsonResponse([
          makeSampleLichessGame('EricRosen', 'OpponentC', Date.UTC(2026, 4, 12, 16, 0, 0)),
        ]);
      }

      // Magnus Lichess substitution: DrNykterstein returns 0 games in 2026, DannyTheDonkey returns 1 game
      if (url === 'https://lichess.org/api/user/DrNykterstein') {
        return makeJsonResponse({ id: 'drnykterstein', username: 'DrNykterstein' });
      }
      if (url.startsWith('https://lichess.org/api/games/user/DrNykterstein')) {
        return makeNdjsonResponse([]);
      }
      if (url === 'https://lichess.org/api/user/DannyTheDonkey') {
        return makeJsonResponse({ id: 'dannythedonkey', username: 'DannyTheDonkey' });
      }
      if (url.startsWith('https://lichess.org/api/games/user/DannyTheDonkey')) {
        return makeNdjsonResponse([
          makeSampleLichessGame('DannyTheDonkey', 'OpponentM', Date.UTC(2026, 5, 1, 18, 0, 0)),
        ]);
      }
      if (url === 'https://api.chess.com/pub/player/magnuscarlsen') {
        return makeJsonResponse({ username: 'MagnusCarlsen', title: 'GM' });
      }
      if (url === 'https://api.chess.com/pub/player/magnuscarlsen/games/archives') {
        return makeJsonResponse({
          archives: ['https://api.chess.com/pub/player/magnuscarlsen/games/2026/05'],
        });
      }
      if (url === 'https://api.chess.com/pub/player/magnuscarlsen/games/2026/05') {
        return makeJsonResponse({
          games: [
            makeSampleChessComGame(
              'MagnusCarlsen',
              'OpponentD',
              Math.floor(Date.UTC(2026, 4, 15) / 1000),
            ),
          ],
        });
      }

      return makeJsonResponse({ message: 'Not Found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const rosenConfig = LEGEND_CANDIDATE_MATRIX.find((c) => c.id === 'rosen')!;
    const rosenVerified = await verifyLegendHandles(rosenConfig, 2026);
    expect(rosenVerified.chessCom).toBe('EricRosen');
    expect(rosenVerified.lichess).toBe('EricRosen');
    // 404 on IMRosen profile meant its archives were never fetched
    expect(fetchUrls).not.toContain('https://api.chess.com/pub/player/imrosen/games/archives');

    const magnusConfig = LEGEND_CANDIDATE_MATRIX.find((c) => c.id === 'magnus')!;
    const magnusVerified = await verifyLegendHandles(magnusConfig, 2026);
    expect(magnusVerified.chessCom).toBe('MagnusCarlsen');
    expect(magnusVerified.lichess).toBe('DannyTheDonkey');
    // manwithavan never needed once DannyTheDonkey succeeded
    expect(fetchUrls).not.toContain('https://lichess.org/api/user/manwithavan');

    // Full live aggregation for rosen with substituted handle
    const rosenAggregated = await fetchAndAggregateLegend(
      rosenConfig,
      2026,
      '2026-12-09T10:00:00.000Z',
    );
    expect(rosenAggregated.source).toBe('live');
    expect(rosenAggregated.handlesVerified).toEqual({
      chessCom: 'EricRosen',
      lichess: 'EricRosen',
    });
    expect(rosenAggregated.avatarAsset).toBe('/avatars/rosen.svg');
    expect(rosenAggregated.stats.totalGames).toBe(3);
    expect(rosenAggregated.stats.isLegend).toBe(true);
    expect(rosenAggregated.stats.dataSource).toBe('live');
    expect(rosenAggregated.opponents.length).toBe(3);
  });

  it('supports single-platform fallback when secondary platform is empty or has 0 games in 2026', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://api.chess.com/pub/player/gothamchess') {
        return makeJsonResponse({ username: 'GothamChess', title: 'IM' });
      }
      if (url === 'https://api.chess.com/pub/player/gothamchess/games/archives') {
        return makeJsonResponse({
          archives: ['https://api.chess.com/pub/player/gothamchess/games/2026/03'],
        });
      }
      if (url === 'https://api.chess.com/pub/player/gothamchess/games/2026/03') {
        return makeJsonResponse({
          games: [
            makeSampleChessComGame(
              'GothamChess',
              'ViewerOne',
              Math.floor(Date.UTC(2026, 2, 12) / 1000),
            ),
          ],
        });
      }

      if (url === 'https://api.chess.com/pub/player/hikaru') {
        return makeJsonResponse({ username: 'Hikaru', title: 'GM' });
      }
      if (url === 'https://api.chess.com/pub/player/hikaru/games/archives') {
        return makeJsonResponse({
          archives: ['https://api.chess.com/pub/player/hikaru/games/2026/04'],
        });
      }
      if (url === 'https://api.chess.com/pub/player/hikaru/games/2026/04') {
        return makeJsonResponse({
          games: [
            makeSampleChessComGame('Hikaru', 'OpponentH', Math.floor(Date.UTC(2026, 3, 2) / 1000)),
          ],
        });
      }
      if (url === 'https://lichess.org/api/user/GMHikaru') {
        return makeJsonResponse({ id: 'gmhikaru', username: 'GMHikaru' });
      }
      if (url.startsWith('https://lichess.org/api/games/user/GMHikaru')) {
        // Only a 2025 game -> 0 games in 2026
        return makeNdjsonResponse([
          makeSampleLichessGame('GMHikaru', 'OldOpp', Date.UTC(2025, 11, 15, 12, 0, 0)),
        ]);
      }

      return makeJsonResponse({ message: 'Not Found' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const gothamConfig = LEGEND_CANDIDATE_MATRIX.find((c) => c.id === 'gotham')!;
    const gothamVerified = await verifyLegendHandles(gothamConfig, 2026);
    expect(gothamVerified.chessCom).toBe('GothamChess');
    expect(gothamVerified.lichess).toBe('');

    const hikaruConfig = LEGEND_CANDIDATE_MATRIX.find((c) => c.id === 'hikaru')!;
    const hikaruVerified = await verifyLegendHandles(hikaruConfig, 2026);
    expect(hikaruVerified.chessCom).toBe('Hikaru');
    expect(hikaruVerified.lichess).toBe('');
  });

  it('throws strict error in offline mode unless allowOfflineFallback is enabled', async () => {
    const offlineFetch = vi.fn(async () => {
      throw new TypeError('fetch failed: ENOTFOUND api.chess.com');
    });
    vi.stubGlobal('fetch', offlineFetch);

    await expect(prebakeLegendsSnapshot({ allowOfflineFallback: false })).rejects.toThrow();

    const fallbackSnapshot = await prebakeLegendsSnapshot({
      allowOfflineFallback: true,
      nowIso: '2026-12-09T10:00:00.000Z',
    });

    expect(fallbackSnapshot.version).toBe(1);
    expect(fallbackSnapshot.seasonYear).toBe(2026);
    expect(fallbackSnapshot.legends).toHaveLength(4);
    expect(fallbackSnapshot.legends.every((l) => l.source === 'demo_snapshot')).toBe(true);
    expect(fallbackSnapshot.legends.every((l) => l.stats.dataSource === 'demo_snapshot')).toBe(
      true,
    );
    expect(fallbackSnapshot).toEqual(
      buildOfflineVerifiedLegendsSnapshot('2026-12-09T10:00:00.000Z'),
    );
  });

  it('uses single-source src/data/legendsSnapshot.ts without duplicate public/data/legends.json and has valid SVG avatars', () => {
    const rootDir = resolve(process.cwd());
    const jsonPath = resolve(rootDir, 'public', 'data', 'legends.json');
    expect(existsSync(jsonPath)).toBe(false);

    const snapshot: LegendsSnapshotFile = LEGENDS_SNAPSHOT;
    expect(snapshot.legends.map((l) => l.id)).toEqual(['hikaru', 'gotham', 'magnus', 'rosen']);

    const maxAllowedTimestamp = Date.UTC(2026, 11, 10);
    expect(Date.parse(snapshot.generatedAt)).toBeLessThanOrEqual(maxAllowedTimestamp);
    for (const entry of snapshot.legends) {
      expect(entry.source).toBe('demo_snapshot');
      expect(entry.stats.dataSource).toBe('demo_snapshot');
      expect(Date.parse(entry.verifiedAt)).toBeLessThanOrEqual(maxAllowedTimestamp);
      expect(entry.stats.fastestCollapse?.url).toBe('#');
      expect(entry.stats.giantKiller?.url).toBe('#');
      expect(entry.stats.closestFlagEscape?.url).toBe('#');
      expect(entry.stats.biggestTimeBankRegret?.url).toBe('#');
      for (const bucket of Object.values(entry.stats.platformSpeedStats)) {
        for (const pt of bucket?.history ?? []) {
          expect(pt.timestamp).toBeLessThanOrEqual(maxAllowedTimestamp);
          expect(pt.url).toBe('#');
        }
      }
      for (const opp of entry.opponents) {
        expect(opp.lastTimestamp).toBeLessThanOrEqual(maxAllowedTimestamp);
      }
    }

    const expectedMonograms: Record<LegendId, string> = {
      hikaru: 'HN',
      gotham: 'GC',
      magnus: 'MC',
      rosen: 'ER',
    };

    for (const id of ['hikaru', 'gotham', 'magnus', 'rosen'] as const) {
      const svgPath = resolve(rootDir, 'public', 'avatars', `${id}.svg`);
      expect(existsSync(svgPath)).toBe(true);
      const svgContent = readFileSync(svgPath, 'utf8').trim();
      expect(svgContent).toBe(buildLegendAvatarSvg(id));
      expect(svgContent).toContain('<svg');
      expect(svgContent).toContain('viewBox="0 0 96 96"');
      expect(svgContent).toContain(expectedMonograms[id]);
    }
  });

  it('loads all 4 SAMPLE_LEGENDS and opponent records synchronously in < 100ms without network fetch', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const t0 = performance.now();
    const legends = SAMPLE_LEGENDS;
    const hikaru = getSampleLegendById('hikaru');
    const gothamOpps = getLegendOpponents('gotham');
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(100);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(legends).toHaveLength(4);
    expect(hikaru?.avatarAsset).toBe('/avatars/hikaru.svg');
    expect(hikaru?.stats.avatarUrl).toBe('/avatars/hikaru.svg');
    expect(gothamOpps.length).toBeGreaterThan(0);
    expect(SAMPLE_LEGEND_OPPONENTS.magnus.length).toBeGreaterThan(0);
  });
});

describe('Phase 4 M1: 2-Player Rivalry Engine (src/engine/rivalry.ts)', () => {
  it('computes strictly symmetric H2H for pre-baked Legend pairs and supports cross-platform & asymmetric fallback', () => {
    const hikaru = getSampleLegendById('hikaru')!;
    const gotham = getSampleLegendById('gotham')!;
    const magnus = getSampleLegendById('magnus')!;

    // Hikaru vs Gotham: 18W-1D-2L <-> 2W-1D-18L
    const hg = computeDirectHeadToHead(
      hikaru.opponents,
      { chessCom: hikaru.stats.chessComHandle, lichess: hikaru.stats.lichessHandle },
      gotham.opponents,
      { chessCom: gotham.stats.chessComHandle, lichess: gotham.stats.lichessHandle },
    );
    const gh = computeDirectHeadToHead(
      gotham.opponents,
      { chessCom: gotham.stats.chessComHandle, lichess: gotham.stats.lichessHandle },
      hikaru.opponents,
      { chessCom: hikaru.stats.chessComHandle, lichess: hikaru.stats.lichessHandle },
    );
    expect(hg.hasSharedPlatform).toBe(true);
    expect(hg.h2h.p1Wins).toBe(18);
    expect(hg.h2h.draws).toBe(1);
    expect(hg.h2h.p2Wins).toBe(2);
    expect(hg.h2h.totalGames).toBe(21);
    expect(gh.h2h.p1Wins).toBe(2);
    expect(gh.h2h.draws).toBe(1);
    expect(gh.h2h.p2Wins).toBe(18);
    expect(gh.h2h.bySpeed.blitz).toEqual({ p1Wins: 2, draws: 1, p2Wins: 12 });
    expect(gh.h2h.bySpeed.bullet).toEqual({ p1Wins: 0, draws: 0, p2Wins: 6 });

    // Magnus vs Hikaru across Chess.com + Lichess: 14W-5D-11L <-> 11W-5D-14L
    const mh = computeDirectHeadToHead(
      magnus.opponents,
      { chessCom: magnus.stats.chessComHandle, lichess: magnus.stats.lichessHandle },
      hikaru.opponents,
      { chessCom: hikaru.stats.chessComHandle, lichess: hikaru.stats.lichessHandle },
    );
    const hm = computeDirectHeadToHead(
      hikaru.opponents,
      { chessCom: hikaru.stats.chessComHandle, lichess: hikaru.stats.lichessHandle },
      magnus.opponents,
      { chessCom: magnus.stats.chessComHandle, lichess: magnus.stats.lichessHandle },
    );
    expect(mh.h2h.p1Wins).toBe(14);
    expect(mh.h2h.draws).toBe(5);
    expect(mh.h2h.p2Wins).toBe(11);
    expect(hm.h2h.p1Wins).toBe(11);
    expect(hm.h2h.draws).toBe(5);
    expect(hm.h2h.p2Wins).toBe(14);

    // Symmetry guard: P1 has empty opponents, P2 has record against P1
    const fallbackH2H = computeDirectHeadToHead(
      [],
      { chessCom: 'AlphaPlayer', lichess: '' },
      [makeOpponent('AlphaPlayer', 'chesscom', 7, 2, 3)],
      { chessCom: 'BetaPlayer', lichess: '' },
    );
    expect(fallbackH2H.hasSharedPlatform).toBe(true);
    expect(fallbackH2H.h2h.p1Wins).toBe(3);
    expect(fallbackH2H.h2h.draws).toBe(2);
    expect(fallbackH2H.h2h.p2Wins).toBe(7);
    expect(fallbackH2H.h2h.totalGames).toBe(12);

    // Cross-platform matchup (P1 Chess.com only vs P2 Lichess only)
    const crossPlatform = computeDirectHeadToHead(
      [makeOpponent('BetaPlayer', 'chesscom', 5, 0, 0)],
      { chessCom: 'AlphaPlayer', lichess: '' },
      [makeOpponent('AlphaPlayer', 'lichess', 4, 0, 0)],
      { chessCom: '', lichess: 'BetaPlayer' },
    );
    expect(crossPlatform.hasSharedPlatform).toBe(false);
    expect(crossPlatform.h2h.totalGames).toBe(0);
  });

  it('computes compatibility & chaos scores accurately and handles edge cases', () => {
    const hikaru = getSampleLegendById('hikaru')!.stats;
    const magnus = getSampleLegendById('magnus')!.stats;

    const comp = computeCompatibilityScore(hikaru, magnus);
    expect(comp.score).toBeGreaterThanOrEqual(0);
    expect(comp.score).toBeLessThanOrEqual(100);
    expect(comp.chaosScore).toBeGreaterThanOrEqual(0);
    expect(comp.chaosScore).toBeLessThanOrEqual(100);
    expect(comp.sharedOpenings).toEqual(['Sicilian Defense', "Queen's Gambit"]);
    expect(comp.breakdown.timeControlOverlap).toBeGreaterThan(0);
    expect(comp.breakdown.openingOverlap).toBeGreaterThan(0);

    // Identical stats -> 100% compatibility
    const selfComp = computeCompatibilityScore(hikaru, hikaru);
    expect(selfComp.score).toBe(100);
    expect(selfComp.breakdown).toEqual({
      timeControlOverlap: 100,
      moveLengthScore: 100,
      openingOverlap: 100,
      lateNightScore: 100,
    });
  });

  it('computes mutualVictims (wins > losses for both), handles midnightWinRate === null, empty openings, and identical handles', () => {
    const base = structuredClone(getSampleLegendById('gotham')!.stats);

    const p1Stats: ChessWrappedStats = {
      ...structuredClone(base),
      displayName: 'PlayerOne',
      chessComHandle: 'PlayerOne',
      lichessHandle: '',
      totalGames: 100,
      peakRating: 2100,
      flagWins: 25,
      flagPct: 40,
      midnightGames: 0,
      midnightWinRate: null,
      midnightStatus: 'no_midnight_games',
      midnightStatusLabel: '0 games after midnight',
      worstTilt: {
        losses: 0,
        minutes: 0,
        dateStr: 'N/A',
        eloDrop: 0,
        startTimestamp: 0,
        endTimestamp: 0,
      },
      openings: [],
    };

    const p2Stats: ChessWrappedStats = {
      ...structuredClone(base),
      displayName: 'PlayerTwo',
      chessComHandle: 'PlayerTwo',
      lichessHandle: '',
      totalGames: 80,
      peakRating: 1950,
      flagWins: 10,
      flagPct: 20,
      midnightGames: 0,
      midnightWinRate: null,
      midnightStatus: 'no_midnight_games',
      midnightStatusLabel: '0 games after midnight',
      worstTilt: {
        losses: 0,
        minutes: 0,
        dateStr: 'N/A',
        eloDrop: 0,
        startTimestamp: 0,
        endTimestamp: 0,
      },
      openings: [],
    };

    const p1Data: RivalryPlayerData = {
      stats: p1Stats,
      opponents: [
        makeOpponent('SharedVictim', 'chesscom', 6, 1, 2), // wins > losses
        makeOpponent('SplitResult', 'chesscom', 5, 0, 2), // wins > losses for p1
        makeOpponent('SharedNemesis', 'chesscom', 1, 0, 5), // losses > wins
      ],
      source: 'cache',
    };

    const p2Data: RivalryPlayerData = {
      stats: p2Stats,
      opponents: [
        makeOpponent('SharedVictim', 'chesscom', 4, 0, 1), // wins > losses -> mutual victim!
        makeOpponent('SplitResult', 'chesscom', 2, 0, 4), // losses > wins for p2 -> NOT mutual victim!
        makeOpponent('SharedNemesis', 'chesscom', 2, 1, 6), // losses > wins
      ],
      source: 'cache',
    };

    const comparison = computeRivalryComparison({
      year: 2026,
      p1: p1Data,
      p2: p2Data,
    });

    expect(comparison.mutualOpponents.map((m) => m.oppName)).toEqual([
      'SharedNemesis',
      'SharedVictim',
      'SplitResult',
    ]);
    expect(comparison.mutualVictims.map((m) => m.oppName)).toEqual(['SharedVictim']);
    expect(comparison.compatibility.breakdown.openingOverlap).toBe(0);
    expect(comparison.compatibility.sharedOpenings).toEqual([]);
    expect(Number.isNaN(comparison.compatibility.score)).toBe(false);
    expect(Number.isNaN(comparison.compatibility.chaosScore)).toBe(false);
    expect(comparison.tiltLoser).toBe('none');
    expect(comparison.eloLeader).toBe('p1');
    expect(comparison.eloDiff).toBe(150);
    expect(comparison.volumeLeader).toBe('p1');
    expect(comparison.flagKing).toBe('p1');
    expect(comparison.verdict).toContain('PlayerOne');
    expect(comparison.verdict).toContain('+150 ELO');

    // Identical handles (p1 === p2)
    const mirrorComparison = computeRivalryComparison({
      year: 2026,
      p1: {
        stats: getSampleLegendById('hikaru')!.stats,
        opponents: getLegendOpponents('hikaru'),
        source: 'legend',
      },
      p2: {
        stats: getSampleLegendById('hikaru')!.stats,
        opponents: getLegendOpponents('hikaru'),
        source: 'legend',
      },
    });
    expect(mirrorComparison.compatibility.score).toBe(100);
    expect(mirrorComparison.eloLeader).toBe('tie');
    expect(mirrorComparison.eloDiff).toBe(0);
    expect(mirrorComparison.volumeLeader).toBe('tie');
    expect(mirrorComparison.flagKing).toBe('tie');
    expect(mirrorComparison.tiltLoser).toBe('tie');
    expect(Number.isNaN(mirrorComparison.compatibility.chaosScore)).toBe(false);
  });
});
