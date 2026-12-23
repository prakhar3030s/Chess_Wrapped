export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  nowFn?: () => number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);

function createAttemptSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal | undefined; cleanup: () => void } {
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;
  if (!hasTimeout) {
    return { signal: callerSignal, cleanup: () => {} };
  }

  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    if (!callerSignal) {
      return { signal: timeoutSignal, cleanup: () => {} };
    }
    if (typeof AbortSignal.any === 'function') {
      return { signal: AbortSignal.any([callerSignal, timeoutSignal]), cleanup: () => {} };
    }

    const controller = new AbortController();
    const onCallerAbort = () => controller.abort(callerSignal.reason);
    const onTimeoutAbort = () => controller.abort(timeoutSignal.reason);

    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else if (timeoutSignal.aborted) {
      controller.abort(timeoutSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
      timeoutSignal.addEventListener('abort', onTimeoutAbort, { once: true });
    }

    return {
      signal: controller.signal,
      cleanup: () => {
        callerSignal.removeEventListener('abort', onCallerAbort);
        timeoutSignal.removeEventListener('abort', onTimeoutAbort);
      },
    };
  }

  const controller = new AbortController();
  const onCallerAbort = () => controller.abort(callerSignal?.reason);
  if (callerSignal?.aborted) {
    controller.abort(callerSignal.reason);
  } else {
    callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  }
  const timer = setTimeout(() => {
    controller.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

function createAbortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };

    const timer = setTimeout(
      () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      },
      Math.max(0, ms),
    );

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function sleepWithAbort(
  ms: number,
  signal?: AbortSignal,
  customSleepFn?: (delayMs: number) => Promise<void>,
): Promise<void> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  if (!customSleepFn) {
    return defaultSleep(ms, signal);
  }

  if (!signal) {
    return customSleepFn(ms);
  }

  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      customSleepFn(ms),
      new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

function parseRetryAfterMs(headerValue: string | null, nowMs: number = Date.now()): number | null {
  if (headerValue === null) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) {
      return null;
    }
    return Math.min(30_000, seconds * 1000);
  }
  const parsedDateMs = Date.parse(trimmed);
  if (Number.isFinite(parsedDateMs)) {
    return Math.min(30_000, Math.max(0, parsedDateMs - nowMs));
  }
  return null;
}

/**
 * Performs `fetch` with exponential backoff + jitter on HTTP 429 and transient 502/503/504 responses,
 * honoring numeric or HTTP-date `Retry-After` headers and `AbortSignal`.
 */
export async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  opts?: RetryOptions,
): Promise<Response> {
  const maxRetries = opts?.maxRetries ?? 3;
  const baseDelayMs = opts?.baseDelayMs ?? 600;
  const randomFn = opts?.randomFn ?? Math.random;
  const sleepFn = opts?.sleepFn;
  const activeFetch = opts?.fetchFn ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const nowFn = opts?.nowFn ?? Date.now;
  const signal = init?.signal ?? undefined;

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const { signal: attemptSignal, cleanup } = createAttemptSignal(signal, timeoutMs);
    const attemptInit: RequestInit | undefined = attemptSignal
      ? { ...init, signal: attemptSignal }
      : init;

    let response: Response;
    try {
      response = await activeFetch(url, attemptInit);
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw createAbortError();
      }
      throw error;
    } finally {
      cleanup();
    }

    if (RETRYABLE_STATUSES.has(response.status) && attempt < maxRetries) {
      const retryAfterMs = parseRetryAfterMs(response.headers?.get('Retry-After') ?? null, nowFn());
      const delayMs =
        retryAfterMs !== null
          ? retryAfterMs
          : baseDelayMs * Math.pow(2, attempt) + randomFn() * (baseDelayMs * 0.5);

      await sleepWithAbort(delayMs, signal, sleepFn);
      continue;
    }

    return response;
  }
}
