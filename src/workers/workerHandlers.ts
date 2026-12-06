import { fetchChessComGames } from '../data/chessComClient.js';
import { fetchLichessGames } from '../data/lichessClient.js';
import { computeWrappedStats } from '../engine/forensics.js';
import { extractOpponentRecords } from '../engine/rivalry.js';
import {
  ApiClientError,
  type FetchOptions,
  type PlatformFetchResult,
  type WorkerErrorMessage,
  type WorkerProgressPayload,
  type WorkerRequestMessage,
  type WorkerWrappedResult,
} from '../types/index.js';
import { isAbortError } from '../utils/retry.js';
import { getLocalDateParts, resolveTimeZone } from '../utils/timezone.js';

export type WorkerErrorCode = WorkerErrorMessage['error']['code'];

export class WorkerTaskError extends Error {
  public readonly code: WorkerErrorCode;

  constructor(code: WorkerErrorCode, message: string) {
    super(message);
    this.name = 'WorkerTaskError';
    this.code = code;
  }
}

export function toWorkerError(error: unknown): WorkerErrorMessage['error'] {
  if (error instanceof WorkerTaskError) {
    return { code: error.code, message: error.message };
  }
  if (error instanceof ApiClientError) {
    return { code: error.code, message: error.message };
  }
  if (isAbortError(error)) {
    return {
      code: 'ABORTED',
      message: error instanceof Error && error.message ? error.message : 'Operation aborted',
    };
  }
  if (error instanceof Error) {
    return { code: 'UNKNOWN', message: error.message || 'Unknown worker error' };
  }
  return { code: 'UNKNOWN', message: String(error || 'Unknown worker error') };
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new WorkerTaskError('ABORTED', 'Operation aborted');
  }
}

function mergeSignals(
  primary?: AbortSignal,
  secondary?: AbortSignal,
): { signal: AbortSignal | undefined; cleanup: () => void } {
  if (!primary) return { signal: secondary, cleanup: () => {} };
  if (!secondary) return { signal: primary, cleanup: () => {} };

  const controller = new AbortController();
  if (primary.aborted || secondary.aborted) {
    controller.abort();
    return { signal: controller.signal, cleanup: () => {} };
  }

  const onAbort = () => controller.abort();
  primary.addEventListener('abort', onAbort, { once: true });
  secondary.addEventListener('abort', onAbort, { once: true });

  return {
    signal: controller.signal,
    cleanup: () => {
      primary.removeEventListener('abort', onAbort);
      secondary.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Pure worker task runner supporting `RUN_WRAPPED` and `AGGREGATE_GAMES` on either
 * a dedicated Web Worker thread or the main-thread fallback.
 */
export async function runForensicsTask(
  req: WorkerRequestMessage,
  emitProgress: (progress: WorkerProgressPayload) => void,
  signal?: AbortSignal,
): Promise<WorkerWrappedResult> {
  if (req.type === 'CANCEL') {
    throw new WorkerTaskError('ABORTED', 'Operation cancelled');
  }

  if (req.type === 'AGGREGATE_GAMES') {
    assertNotAborted(signal);
    const {
      chessComHandle,
      lichessHandle,
      avatarUrl,
      year,
      timeZone,
      games,
      truncated,
      truncationLimit,
      warnings = [],
    } = req.payload;

    const resolvedTz = resolveTimeZone(timeZone);
    emitProgress({
      phase: 'aggregating',
      message: `Aggregating ${games.length} games...`,
      gamesParsed: games.length,
      pct: 60,
    });

    assertNotAborted(signal);

    const stats = computeWrappedStats({
      chessComHandle,
      lichessHandle,
      avatarUrl,
      year,
      timeZone: resolvedTz,
      games,
      truncated,
      truncationLimit,
    });

    const yearGames = games.filter((g) => getLocalDateParts(g.timestamp, resolvedTz).year === year);
    const opponents = extractOpponentRecords(yearGames);

    assertNotAborted(signal);

    emitProgress({
      phase: 'complete',
      message: `Wrapped ready (${stats.totalGames} games)`,
      gamesParsed: stats.totalGames,
      pct: 100,
    });

    return {
      stats,
      opponents,
      warnings: [...warnings],
    };
  }

  // RUN_WRAPPED
  assertNotAborted(signal);

  const { chessComUser, lichessUser, year, timeZone, options } = req.payload;
  const cleanCc = (chessComUser ?? '').trim().replace(/^@/, '');
  const cleanLi = (lichessUser ?? '').trim().replace(/^@/, '');

  if (!cleanCc && !cleanLi) {
    throw new WorkerTaskError(
      'NOT_FOUND',
      'At least one Chess.com or Lichess username is required.',
    );
  }

  const resolvedTz = resolveTimeZone(timeZone || options?.timeZone);
  const { signal: mergedSignal, cleanup } = mergeSignals(signal, options?.signal);

  try {
    const fetchOptions: FetchOptions = {
      ...options,
      timeZone: resolvedTz,
      signal: mergedSignal,
    };

    const hasBoth = Boolean(cleanCc && cleanLi);
    let ccResult: PlatformFetchResult | null = null;
    let liResult: PlatformFetchResult | null = null;

    if (cleanCc) {
      assertNotAborted(mergedSignal);
      ccResult = await fetchChessComGames(cleanCc, year, fetchOptions, (p) => {
        emitProgress({
          ...p,
          pct: hasBoth ? Math.round(p.pct * 0.42) : Math.round(p.pct * 0.85),
        });
      });
    }

    if (cleanLi) {
      assertNotAborted(mergedSignal);
      const ccCount = ccResult?.games.length ?? 0;
      liResult = await fetchLichessGames(cleanLi, year, fetchOptions, (p) => {
        emitProgress({
          ...p,
          gamesParsed: ccCount + p.gamesParsed,
          pct: hasBoth ? 43 + Math.round(p.pct * 0.42) : Math.round(p.pct * 0.85),
        });
      });
    }

    assertNotAborted(mergedSignal);

    const combinedGames = [...(ccResult?.games ?? []), ...(liResult?.games ?? [])];
    const warnings = [...(ccResult?.warnings ?? []), ...(liResult?.warnings ?? [])];

    if (combinedGames.length === 0) {
      throw new WorkerTaskError('NO_GAMES', `No games found for ${year}.`);
    }

    emitProgress({
      phase: 'aggregating',
      message: `Running forensics on ${combinedGames.length} games...`,
      gamesParsed: combinedGames.length,
      pct: 90,
    });

    const truncated = Boolean(ccResult?.truncated || liResult?.truncated);
    const truncationLimit = truncated
      ? (ccResult?.truncationLimit ?? liResult?.truncationLimit ?? fetchOptions.maxGames)
      : undefined;

    const stats = computeWrappedStats({
      chessComHandle: ccResult?.profile.displayName || cleanCc || undefined,
      lichessHandle: liResult?.profile.displayName || cleanLi || undefined,
      avatarUrl: ccResult?.profile.avatarUrl,
      year,
      timeZone: resolvedTz,
      games: combinedGames,
      truncated,
      truncationLimit,
    });

    const yearGames = combinedGames.filter(
      (g) => getLocalDateParts(g.timestamp, resolvedTz).year === year,
    );
    const opponents = extractOpponentRecords(yearGames);

    assertNotAborted(mergedSignal);

    emitProgress({
      phase: 'complete',
      message: `Wrapped ready (${stats.totalGames} games)`,
      gamesParsed: stats.totalGames,
      pct: 100,
    });

    return {
      stats,
      opponents,
      warnings,
    };
  } finally {
    cleanup();
  }
}
