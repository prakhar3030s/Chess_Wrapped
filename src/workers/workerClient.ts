import type {
  FetchOptions,
  WorkerProgressPayload,
  WorkerRequestMessage,
  WorkerResponseMessage,
  WorkerWrappedResult,
} from '../types/index.js';
import { runForensicsTask, toWorkerError, WorkerTaskError } from './workerHandlers.js';

export type RunWrappedPayload = Extract<WorkerRequestMessage, { type: 'RUN_WRAPPED' }>['payload'];
export type AggregateGamesPayload = Extract<
  WorkerRequestMessage,
  { type: 'AGGREGATE_GAMES' }
>['payload'];

export interface WorkerTaskHandle {
  promise: Promise<WorkerWrappedResult>;
  cancel: () => void;
}

let nextRequestSeq = 1;

function createRequestId(prefix: string): string {
  nextRequestSeq += 1;
  return `${prefix}-${Date.now()}-${nextRequestSeq}`;
}

function stripSignalFromOptions(options?: FetchOptions): {
  serializableOptions?: FetchOptions;
  externalSignal?: AbortSignal;
} {
  if (!options) {
    return { serializableOptions: undefined, externalSignal: undefined };
  }
  const { signal, ...rest } = options;
  return {
    serializableOptions: rest,
    externalSignal: signal,
  };
}

function executeInWorkerOrFallback(
  req: WorkerRequestMessage,
  onProgress?: (progress: WorkerProgressPayload) => void,
  useWorker: boolean = true,
  externalSignal?: AbortSignal,
): WorkerTaskHandle {
  if (typeof Worker !== 'undefined' && useWorker) {
    if (externalSignal?.aborted) {
      return {
        promise: Promise.reject(new WorkerTaskError('ABORTED', 'Operation aborted')),
        cancel: () => {},
      };
    }

    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('./forensics.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      worker = null;
    }

    if (worker) {
      let settled = false;
      let rejectFn: ((reason?: unknown) => void) | null = null;
      let abortListener: (() => void) | null = null;

      const cleanup = () => {
        if (externalSignal && abortListener) {
          externalSignal.removeEventListener('abort', abortListener);
          abortListener = null;
        }
        if (worker) {
          worker.onmessage = null;
          worker.onerror = null;
          if (typeof worker.terminate === 'function') {
            worker.terminate();
          }
          worker = null;
        }
      };

      const cancel = () => {
        if (settled) return;
        settled = true;
        cleanup();
        rejectFn?.(new WorkerTaskError('ABORTED', 'Operation aborted'));
      };

      const promise = new Promise<WorkerWrappedResult>((resolve, reject) => {
        rejectFn = reject;

        if (externalSignal?.aborted) {
          settled = true;
          cleanup();
          reject(new WorkerTaskError('ABORTED', 'Operation aborted'));
          return;
        }

        if (externalSignal) {
          abortListener = () => cancel();
          externalSignal.addEventListener('abort', abortListener, { once: true });
        }

        const activeWorker = worker!;
        activeWorker.onmessage = (ev: MessageEvent<WorkerResponseMessage>) => {
          const msg = ev.data;
          if (!msg || msg.requestId !== req.requestId || settled) {
            return;
          }

          if (msg.type === 'PROGRESS') {
            onProgress?.(msg.progress);
            return;
          }

          if (msg.type === 'RESULT') {
            settled = true;
            cleanup();
            resolve(msg.result);
            return;
          }

          if (msg.type === 'ERROR') {
            settled = true;
            cleanup();
            reject(new WorkerTaskError(msg.error.code, msg.error.message));
          }
        };

        activeWorker.onerror = (ev: ErrorEvent) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new WorkerTaskError('UNKNOWN', ev.message || 'Web Worker execution failed'));
        };

        activeWorker.postMessage(req);
      });

      return { promise, cancel };
    }
  }

  // Main-thread fallback (Node/Vitest or when useWorker === false)
  const controller = new AbortController();
  let abortListener: (() => void) | null = null;

  if (externalSignal?.aborted) {
    controller.abort();
  } else if (externalSignal) {
    abortListener = () => controller.abort();
    externalSignal.addEventListener('abort', abortListener, { once: true });
  }

  const promise = runForensicsTask(
    req,
    (progress) => {
      onProgress?.(progress);
    },
    controller.signal,
  )
    .catch((err: unknown) => {
      const mapped = toWorkerError(err);
      throw new WorkerTaskError(mapped.code, mapped.message);
    })
    .finally(() => {
      if (externalSignal && abortListener) {
        externalSignal.removeEventListener('abort', abortListener);
        abortListener = null;
      }
    });

  return {
    promise,
    cancel: () => controller.abort(),
  };
}

/**
 * Runs a full Chess.com / Lichess fetch + Chess Forensics aggregation inside the Web Worker
 * (or falls back cleanly to the main thread when `Worker` is unavailable).
 */
export function runWrappedInWorker(
  payload: RunWrappedPayload,
  onProgress?: (progress: WorkerProgressPayload) => void,
  useWorker: boolean = true,
): WorkerTaskHandle {
  const { serializableOptions, externalSignal } = stripSignalFromOptions(payload.options);
  const req: WorkerRequestMessage = {
    type: 'RUN_WRAPPED',
    requestId: createRequestId('wrapped'),
    payload: {
      ...payload,
      options: serializableOptions,
    },
  };

  return executeInWorkerOrFallback(req, onProgress, useWorker, externalSignal);
}

/**
 * Runs Chess Forensics aggregation on pre-fetched `NormalizedGame[]` inside the Web Worker
 * (or falls back cleanly to the main thread when `Worker` is unavailable).
 */
export function aggregateGamesInWorker(
  payload: AggregateGamesPayload,
  onProgress?: (progress: WorkerProgressPayload) => void,
  useWorker: boolean = true,
): WorkerTaskHandle {
  const req: WorkerRequestMessage = {
    type: 'AGGREGATE_GAMES',
    requestId: createRequestId('agg'),
    payload,
  };

  return executeInWorkerOrFallback(req, onProgress, useWorker);
}
