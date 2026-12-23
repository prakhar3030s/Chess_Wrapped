import type {
  ChessWrappedStats,
  LegendId,
  LegendSnapshotEntry,
  OpponentRecord,
} from '../types/index.js';
import { LEGENDS_SNAPSHOT } from './legendsSnapshot.js';

export interface SampleLegendEntry {
  id: LegendId;
  tagline: string;
  avatarAsset: string;
  source: 'live' | 'demo_snapshot';
  verifiedAt: string;
  handlesVerified: {
    chessCom: string;
    lichess: string;
  };
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
}

export function isDemoStats(stats: Pick<ChessWrappedStats, 'isLegend' | 'dataSource'>): boolean {
  return Boolean(stats.isLegend && stats.dataSource !== 'live');
}

function toSampleLegendEntry(entry: LegendSnapshotEntry): SampleLegendEntry {
  return {
    id: entry.id,
    tagline: entry.tagline,
    avatarAsset: entry.avatarAsset,
    source: entry.source,
    verifiedAt: entry.verifiedAt,
    handlesVerified: entry.handlesVerified,
    stats: {
      ...entry.stats,
      dataSource: entry.stats.dataSource ?? (entry.source === 'live' ? 'live' : 'demo_snapshot'),
    },
    opponents: entry.opponents,
  };
}

export const SAMPLE_LEGENDS: readonly SampleLegendEntry[] =
  LEGENDS_SNAPSHOT.legends.map(toSampleLegendEntry);

export const SAMPLE_LEGEND_OPPONENTS: Readonly<Record<LegendId, OpponentRecord[]>> = {
  hikaru: SAMPLE_LEGENDS.find((l) => l.id === 'hikaru')?.opponents ?? [],
  gotham: SAMPLE_LEGENDS.find((l) => l.id === 'gotham')?.opponents ?? [],
  magnus: SAMPLE_LEGENDS.find((l) => l.id === 'magnus')?.opponents ?? [],
  rosen: SAMPLE_LEGENDS.find((l) => l.id === 'rosen')?.opponents ?? [],
};

export function getSampleLegendById(id: string): SampleLegendEntry | undefined {
  return SAMPLE_LEGENDS.find((entry) => entry.id === id);
}

export function getLegendOpponents(id: string): OpponentRecord[] {
  const entry = getSampleLegendById(id);
  return entry ? entry.opponents : [];
}
