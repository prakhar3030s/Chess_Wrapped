import type { ChessWrappedStats, LegendId, LegendSnapshotEntry, OpponentRecord } from '../types';
import { LEGENDS_SNAPSHOT } from './legendsSnapshot';

export interface SampleLegendEntry {
  id: LegendId;
  tagline: string;
  avatarAsset: string;
  source: 'live' | 'verified_snapshot';
  verifiedAt: string;
  handlesVerified: {
    chessCom: string;
    lichess: string;
  };
  stats: ChessWrappedStats;
  opponents: OpponentRecord[];
}

function toSampleLegendEntry(entry: LegendSnapshotEntry): SampleLegendEntry {
  return {
    id: entry.id,
    tagline: entry.tagline,
    avatarAsset: entry.avatarAsset,
    source: entry.source,
    verifiedAt: entry.verifiedAt,
    handlesVerified: entry.handlesVerified,
    stats: entry.stats,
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
