import type { NormalizedGame } from '../types/index.js';
import { getLocalDateParts, resolveTimeZone, type LocalDateParts } from '../utils/timezone.js';

export interface CalendarHeatmapResult {
  monthlyCounts: number[];
  heatmapStartDow: number;
  heatmapColumns: number;
  heatmapDays: number[];
  heatmapMatrix: (number | null)[];
}

const MS_PER_DAY = 86_400_000;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function createHeatmapContext(year: number) {
  const daysInYear = isLeapYear(year) ? 366 : 365;
  const heatmapStartDow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const heatmapColumns = Math.ceil((heatmapStartDow + daysInYear) / 7);
  const monthlyCounts = new Array<number>(12).fill(0);
  const heatmapDays = new Array<number>(daysInYear).fill(0);
  const jan1UtcMs = Date.UTC(year, 0, 1);

  return {
    daysInYear,
    heatmapStartDow,
    heatmapColumns,
    monthlyCounts,
    heatmapDays,
    jan1UtcMs,
  };
}

function binDateParts(
  parts: Pick<LocalDateParts, 'year' | 'month' | 'day'>,
  targetYear: number,
  jan1UtcMs: number,
  daysInYear: number,
  monthlyCounts: number[],
  heatmapDays: number[],
): void {
  if (parts.year !== targetYear) return;

  if (parts.month >= 1 && parts.month <= 12) {
    monthlyCounts[parts.month - 1]++;
  }

  const dayIdx = Math.round(
    (Date.UTC(parts.year, parts.month - 1, parts.day) - jan1UtcMs) / MS_PER_DAY,
  );
  if (dayIdx >= 0 && dayIdx < daysInYear) {
    heatmapDays[dayIdx]++;
  }
}

function finalizeHeatmap(
  heatmapStartDow: number,
  heatmapColumns: number,
  daysInYear: number,
  monthlyCounts: number[],
  heatmapDays: number[],
): CalendarHeatmapResult {
  const heatmapMatrix = new Array<number | null>(heatmapColumns * 7).fill(null);
  for (let d = 0; d < daysInYear; d++) {
    heatmapMatrix[heatmapStartDow + d] = heatmapDays[d];
  }

  return {
    monthlyCounts,
    heatmapStartDow,
    heatmapColumns,
    heatmapDays,
    heatmapMatrix,
  };
}

/**
 * Builds local-timezone calendar heatmap directly from precomputed `LocalDateParts[]`,
 * avoiding redundant `Intl.DateTimeFormat` conversions when called from `computeWrappedStats`.
 */
export function buildCalendarHeatmapFromParts(
  partsList: readonly Pick<LocalDateParts, 'year' | 'month' | 'day'>[],
  year: number,
): CalendarHeatmapResult {
  const ctx = createHeatmapContext(year);
  for (const parts of partsList) {
    binDateParts(parts, year, ctx.jan1UtcMs, ctx.daysInYear, ctx.monthlyCounts, ctx.heatmapDays);
  }
  return finalizeHeatmap(
    ctx.heatmapStartDow,
    ctx.heatmapColumns,
    ctx.daysInYear,
    ctx.monthlyCounts,
    ctx.heatmapDays,
  );
}

/**
 * Builds local-timezone calendar heatmap (53x7 column-major matrix aligned to Jan 1 weekday)
 * and monthly counts for `year`. Only games whose local year matches `year` are binned.
 */
export function buildCalendarHeatmap(
  games: NormalizedGame[],
  year: number,
  timeZone: string,
): CalendarHeatmapResult {
  const resolvedTz = resolveTimeZone(timeZone);
  const ctx = createHeatmapContext(year);

  for (const game of games) {
    const parts = getLocalDateParts(game.timestamp, resolvedTz);
    binDateParts(parts, year, ctx.jan1UtcMs, ctx.daysInYear, ctx.monthlyCounts, ctx.heatmapDays);
  }

  return finalizeHeatmap(
    ctx.heatmapStartDow,
    ctx.heatmapColumns,
    ctx.daysInYear,
    ctx.monthlyCounts,
    ctx.heatmapDays,
  );
}
