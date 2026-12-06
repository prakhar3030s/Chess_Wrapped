export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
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

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (headerValue === null) {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!trimmed) {
    return null;
  }
  const seconds = Number(trimmed);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return null;
  }
  return Math.min(30_000, seconds * 1000);
}

/**
 * Performs `fetch` with exponential backoff + jitter on HTTP 429 responses,
 * honoring numeric `Retry-After` headers and `AbortSignal`.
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
  const signal = init?.signal ?? undefined;

  for (let attempt = 0; ; attempt++) {
    if (signal?.aborted) {
      throw createAbortError();
    }

    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) {
        throw createAbortError();
      }
      throw error;
    }

    if (response.status === 429 && attempt < maxRetries) {
      const retryAfterMs = parseRetryAfterMs(response.headers?.get('Retry-After') ?? null);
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
