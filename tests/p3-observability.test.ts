import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import healthHandler from '../api/health.js';
import { ErrorBoundary } from '../src/components/ErrorBoundary.js';
import { getDefaultSeasonYear } from '../src/config/season.js';
import { handleAvatarProxyRequest } from '../src/edge/avatarHandler.js';
import { createMemoryCacheStore } from '../src/edge/cacheStore.js';
import { createRequestId, logApiEvent } from '../src/edge/logger.js';
import { handleOgEdgeRequest } from '../src/edge/ogHandler.js';
import { handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';
import * as errorReporting from '../src/utils/errorReporting.js';

describe('P3-M3 Structured API Logger (src/edge/logger.ts)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits single-line structured JSON via console.warn for info/warn and console.error for error, redacting secrets', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const requestId = createRequestId();
    expect(typeof requestId).toBe('string');
    expect(requestId.length).toBeGreaterThan(6);

    const circular: Record<string, unknown> = { ok: true };
    circular.self = circular;

    logApiEvent({
      level: 'info',
      route: '/api/wrapped',
      event: 'wrapped_cache_hit',
      requestId,
      status: 200,
      durationMs: 12.7,
      cacheStatus: 'HIT',
      key: 'cw:edge:v1:2026|cc=hikaru',
      meta: {
        token: 'super-secret-token',
        upstashToken: 'upstash-secret',
        authorization: 'Bearer abc.def.ghi',
        dsn: 'https://pub@o123.ingest.sentry.io/456',
        nestedUrl: 'https://user:pass@example.com/path?token=mysecret&foo=bar',
        circular,
      },
    });

    logApiEvent({
      level: 'warn',
      route: '/api/avatar',
      event: 'rate_limited',
      requestId,
      status: 429,
      durationMs: 1,
    });

    logApiEvent({
      level: 'error',
      route: 'cacheStore',
      event: 'upstash_cache_set_error',
      requestId,
      status: 500,
      error: 'Auth failed with Bearer xyz123secret against https://u:p@redis.example.com',
    });

    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(errSpy).toHaveBeenCalledTimes(1);

    const infoLine = String(warnSpy.mock.calls[0][0]);
    const warnLine = String(warnSpy.mock.calls[1][0]);
    const errLine = String(errSpy.mock.calls[0][0]);

    expect(infoLine).not.toContain('\n');
    expect(warnLine).not.toContain('\n');
    expect(errLine).not.toContain('\n');

    const parsedInfo = JSON.parse(infoLine) as Record<string, unknown>;
    expect(parsedInfo).toMatchObject({
      level: 'info',
      route: '/api/wrapped',
      event: 'wrapped_cache_hit',
      requestId,
      status: 200,
      durationMs: 13,
      cacheStatus: 'HIT',
      key: 'cw:edge:v1:2026|cc=hikaru',
    });
    expect(typeof parsedInfo.ts).toBe('string');
    expect(Number.isNaN(Date.parse(String(parsedInfo.ts)))).toBe(false);

    const meta = parsedInfo.meta as Record<string, unknown>;
    expect(meta.token).toBe('[REDACTED]');
    expect(meta.upstashToken).toBe('[REDACTED]');
    expect(meta.authorization).toBe('[REDACTED]');
    expect(meta.dsn).toBe('[REDACTED]');
    expect(meta.nestedUrl).toBe('https://[REDACTED]@example.com/path?token=[REDACTED]&foo=bar');
    expect((meta.circular as Record<string, unknown>).self).toBe('[Circular]');

    const parsedErr = JSON.parse(errLine) as Record<string, unknown>;
    expect(parsedErr.level).toBe('error');
    expect(String(parsedErr.error)).not.toContain('xyz123secret');
    expect(String(parsedErr.error)).not.toContain('u:p@');
    expect(String(parsedErr.error)).toContain('Bearer [REDACTED]');
  });

  it('logs structured events with requestId from wrapped, avatar, and og handlers', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const cache = createMemoryCacheStore();
    const badWrappedRes = await handleWrappedEdgeRequest(
      new Request('https://chesswrapped.com/api/wrapped?y=2026'),
      { cache, rateLimit: false },
    );
    expect(badWrappedRes.status).toBe(400);

    const avatarFetch = vi.fn(
      async () =>
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
    );
    const avatarRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
      ),
      { fetchFn: avatarFetch as typeof fetch, rateLimit: false },
    );
    expect(avatarRes.status).toBe(200);

    const ogRes = await handleOgEdgeRequest(
      new Request('https://chesswrapped.com/api/og?theme=neon'),
      { rateLimit: false },
    );
    expect(ogRes.status).toBe(200);

    const logs = warnSpy.mock.calls.map((c) => JSON.parse(String(c[0])) as Record<string, unknown>);
    const wrappedLog = logs.find((l) => l.route === '/api/wrapped');
    const avatarLog = logs.find((l) => l.route === '/api/avatar');
    const ogLog = logs.find((l) => l.route === '/api/og');

    expect(wrappedLog).toMatchObject({
      level: 'warn',
      route: '/api/wrapped',
      event: 'invalid_request',
      status: 400,
    });
    expect(typeof wrappedLog?.requestId).toBe('string');

    expect(avatarLog).toMatchObject({
      level: 'info',
      route: '/api/avatar',
      event: 'avatar_proxied',
      status: 200,
    });
    expect(typeof avatarLog?.requestId).toBe('string');

    expect(ogLog).toMatchObject({
      level: 'info',
      route: '/api/og',
      event: 'og_rendered',
      status: 200,
    });
    expect(typeof ogLog?.requestId).toBe('string');
  });
});

describe('P3-M3 Healthcheck Endpoint (api/health.ts)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('exports Vercel Web Standard { fetch } handling GET, HEAD, 405, and cacheConfigured', async () => {
    expect(typeof healthHandler).toBe('object');
    expect(typeof healthHandler.fetch).toBe('function');

    vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');

    const getRes = await healthHandler.fetch(new Request('https://chesswrapped.com/api/health'));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('Cache-Control')).toBe('no-store');
    expect(getRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(getRes.headers.get('Content-Type')).toContain('application/json');

    const body = (await getRes.json()) as {
      ok: boolean;
      status: string;
      service: string;
      timestamp: string;
      defaultSeasonYear: number;
      cacheConfigured: boolean;
    };
    expect(body.ok).toBe(true);
    expect(body.status).toBe('healthy');
    expect(body.service).toBe('chess-wrapped');
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
    expect(body.defaultSeasonYear).toBe(getDefaultSeasonYear());
    expect(body.cacheConfigured).toBe(false);

    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.example.upstash.io');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'upstash-token');

    const getConfiguredRes = await healthHandler.fetch(
      new Request('https://chesswrapped.com/api/health'),
    );
    expect(getConfiguredRes.status).toBe(200);
    const configuredBody = (await getConfiguredRes.json()) as { cacheConfigured: boolean };
    expect(configuredBody.cacheConfigured).toBe(true);

    const headRes = await healthHandler.fetch(
      new Request('https://chesswrapped.com/api/health', { method: 'HEAD' }),
    );
    expect(headRes.status).toBe(200);
    expect(headRes.headers.get('Cache-Control')).toBe('no-store');
    expect(headRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(await headRes.text()).toBe('');

    const postRes = await healthHandler.fetch(
      new Request('https://chesswrapped.com/api/health', { method: 'POST' }),
    );
    expect(postRes.status).toBe(405);
    expect(postRes.headers.get('Allow')).toBe('GET, HEAD');
    expect(postRes.headers.get('Cache-Control')).toBe('no-store');
    expect(postRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});

describe('P3-M3 Client Error Reporting & ErrorBoundary Integration', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('logs structured error payload without calling fetch when VITE_SENTRY_DSN is unset or invalid', () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubEnv('VITE_SENTRY_DSN', '');

    errorReporting.reportClientError(new Error('Client boom'), {
      componentStack: 'at App',
      secretToken: 'should-redact',
    });

    expect(errSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errSpy.mock.calls[0][0])) as Record<string, unknown>;
    expect(logged.source).toBe('chess-wrapped-client');
    expect(logged.error).toMatchObject({ name: 'Error', message: 'Client boom' });
    expect(logged.context).toMatchObject({
      componentStack: 'at App',
      secretToken: '[REDACTED]',
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Non-https DSN must also be ignored safely
    vi.stubEnv('VITE_SENTRY_DSN', 'http://publickey@insecure.example.com/123');
    errorReporting.reportClientError('string failure');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('dispatches non-blocking keepalive Sentry envelope when valid https: VITE_SENTRY_DSN is configured', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = vi.fn(async () => {
      throw new Error('Network offline');
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_SENTRY_DSN', 'https://pubKey123@o999.ingest.sentry.io/42');

    expect(() =>
      errorReporting.reportClientError(new TypeError('Null board state'), {
        componentStack: 'at StoryFlow',
      }),
    ).not.toThrow();

    expect(errSpy).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [endpoint, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(endpoint).toBe('https://o999.ingest.sentry.io/api/42/envelope/');
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    const headers = init.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/x-sentry-envelope');
    expect(headers['X-Sentry-Auth']).toContain('sentry_key=pubKey123');
    const lines = String(init.body).split('\n');
    expect(lines).toHaveLength(3);
    const eventPayload = JSON.parse(lines[2]) as {
      exception: { values: Array<{ type: string; value: string }> };
      extra: { componentStack: string };
    };
    expect(eventPayload.exception.values[0]).toEqual({
      type: 'TypeError',
      value: 'Null board state',
    });
    expect(eventPayload.extra.componentStack).toBe('at StoryFlow');
  });

  it('wires ErrorBoundary.componentDidCatch to reportClientError with componentStack', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reportSpy = vi.spyOn(errorReporting, 'reportClientError');

    function CrashComponent(): null {
      throw new Error('Exploded board');
    }

    render(createElement(ErrorBoundary, null, createElement(CrashComponent)));

    expect(screen.getByTestId('error-boundary-fallback')).toBeInTheDocument();
    expect(reportSpy).toHaveBeenCalledTimes(1);
    expect(reportSpy).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Exploded board' }),
      expect.objectContaining({ componentStack: expect.any(String) }),
    );
  });
});
