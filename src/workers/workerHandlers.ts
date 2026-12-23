import { fetchChessComGames } from '../data/chessComClient.js';
import { fetchLichessGames } from '../data/lichessClient.js';
import { computeWrappedStatsWithOpponents } from '../engine/forensics.js';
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
import { resolveTimeZone } from '../utils/timezone.js';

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

    const { stats, opponents } = computeWrappedStatsWithOpponents({
      chessComHandle,
      lichessHandle,
      avatarUrl,
      year,
      timeZone: resolvedTz,
      games,
      truncated,
      truncationLimit,
    });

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
    const partialWarnings: string[] = [];

    const formatFailureReason = (reason: unknown): string => {
      if (reason instanceof Error && reason.message.trim()) {
        return reason.message.trim();
      }
      return String(reason || 'request failed');
    };

    if (hasBoth) {
      assertNotAborted(mergedSignal);
      let ccPct = 0;
      let liPct = 0;
      let ccGamesParsed = 0;
      let liGamesParsed = 0;

      const [ccSettled, liSettled] = await Promise.allSettled([
        fetchChessComGames(cleanCc, year, fetchOptions, (p) => {
          ccPct = p.pct;
          ccGamesParsed = p.gamesParsed;
          emitProgress({
            ...p,
            gamesParsed: ccGamesParsed + liGamesParsed,
            pct: Math.round(((ccPct + liPct) / 2) * 0.85),
          });
        }),
        fetchLichessGames(cleanLi, year, fetchOptions, (p) => {
          liPct = p.pct;
          liGamesParsed = p.gamesParsed;
          emitProgress({
            ...p,
            gamesParsed: ccGamesParsed + liGamesParsed,
            pct: Math.round(((ccPct + liPct) / 2) * 0.85),
          });
        }),
      ]);

      assertNotAborted(mergedSignal);

      if (ccSettled.status === 'rejected' && liSettled.status === 'rejected') {
        if (isAbortError(ccSettled.reason)) throw ccSettled.reason;
        if (isAbortError(liSettled.reason)) throw liSettled.reason;
        throw ccSettled.reason;
      }

      if (ccSettled.status === 'fulfilled') {
        ccResult = ccSettled.value;
      } else {
        partialWarnings.push(
          `Chess.com fetch failed (${formatFailureReason(ccSettled.reason)}); showing Lichess results only.`,
        );
      }

      if (liSettled.status === 'fulfilled') {
        liResult = liSettled.value;
      } else {
        partialWarnings.push(
          `Lichess fetch failed (${formatFailureReason(liSettled.reason)}); showing Chess.com results only.`,
        );
      }
    } else if (cleanCc) {
      assertNotAborted(mergedSignal);
      ccResult = await fetchChessComGames(cleanCc, year, fetchOptions, (p) => {
        emitProgress({
          ...p,
          pct: Math.round(p.pct * 0.85),
        });
      });
    } else if (cleanLi) {
      assertNotAborted(mergedSignal);
      liResult = await fetchLichessGames(cleanLi, year, fetchOptions, (p) => {
        emitProgress({
          ...p,
          pct: Math.round(p.pct * 0.85),
        });
      });
    }

    assertNotAborted(mergedSignal);

    const combinedGames = [...(ccResult?.games ?? []), ...(liResult?.games ?? [])];
    const warnings = [
      ...(ccResult?.warnings ?? []),
      ...(liResult?.warnings ?? []),
      ...partialWarnings,
    ];

    if (combinedGames.length === 0) {
      throw new WorkerTaskError('NO_GAMES', `No ${year} games found in ${resolvedTz}.`);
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

    const { stats, opponents } = computeWrappedStatsWithOpponents({
      chessComHandle: ccResult ? ccResult.profile.displayName || cleanCc || undefined : undefined,
      lichessHandle: liResult ? liResult.profile.displayName || cleanLi || undefined : undefined,
      avatarUrl: ccResult?.profile.avatarUrl ?? liResult?.profile.avatarUrl,
      year,
      timeZone: resolvedTz,
      games: combinedGames,
      truncated,
      truncationLimit,
    });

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
