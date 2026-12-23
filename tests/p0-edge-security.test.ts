import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Slide5HighsLows } from '../src/components/slides/Slide5HighsLows.js';
import { getSampleLegendById } from '../src/data/sampleLegends.js';
import {
  ALLOWED_AVATAR_MIME,
  handleAvatarProxyRequest,
  MAX_AVATAR_BYTES,
  resolveAllowedCorsOrigin,
  validateAvatarTargetUrl,
} from '../src/edge/avatarHandler.js';
import { isSafeHttpUrl } from '../src/utils/urlSafety.js';

describe('P0-M3: Avatar Proxy Security', () => {
  it('validates target URLs strictly (HTTPS, no port, no userinfo, allowlisted host, no hostname echo)', () => {
    expect(validateAvatarTargetUrl(null)).toMatchObject({ ok: false, status: 400 });
    expect(validateAvatarTargetUrl('   ')).toMatchObject({ ok: false, status: 400 });
    expect(validateAvatarTargetUrl('not a url')).toMatchObject({ ok: false, status: 400 });

    expect(validateAvatarTargetUrl('http://images.chesscomfiles.com/a.png')).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(validateAvatarTargetUrl('https://images.chesscomfiles.com:8443/a.png')).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(
      validateAvatarTargetUrl('https://user:pass@images.chesscomfiles.com/a.png'),
    ).toMatchObject({
      ok: false,
      status: 403,
    });
    expect(validateAvatarTargetUrl('https://user@lichess1.org/a.png')).toMatchObject({
      ok: false,
      status: 403,
    });

    const evilResult = validateAvatarTargetUrl('https://evil-internal-host.example/secret.png');
    expect(evilResult).toMatchObject({ ok: false, status: 403 });
    if (!evilResult.ok) {
      expect(evilResult.error).not.toContain('evil-internal-host.example');
    }

    const metadataResult = validateAvatarTargetUrl('https://169.254.169.254/latest/meta-data/');
    expect(metadataResult).toMatchObject({ ok: false, status: 403 });
    if (!metadataResult.ok) {
      expect(metadataResult.error).not.toContain('169.254.169.254');
    }

    expect(validateAvatarTargetUrl('https://images.chesscomfiles.com/uploads/user.png').ok).toBe(
      true,
    );
    expect(validateAvatarTargetUrl('https://www.chess.com/bundles/web/images/avatar.png').ok).toBe(
      true,
    );
    expect(validateAvatarTargetUrl('https://lichess1.org/assets/avatar.webp').ok).toBe(true);
    expect(validateAvatarTargetUrl('https://lichess.org/assets/avatar.avif').ok).toBe(true);
  });

  it('fetches with redirect=manual, raster Accept, timeout signal, and validates up to 2 redirect hops', async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const calls: Array<{
      url: string;
      redirect?: RequestRedirect;
      accept: string | null;
      hasSignal: boolean;
    }> = [];

    const twoHopFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      calls.push({
        url,
        redirect: init?.redirect,
        accept: headers.get('Accept'),
        hasSignal: Boolean(init?.signal),
      });

      if (url === 'https://www.chess.com/avatar/1') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://images.chesscomfiles.com/step2.png' },
        });
      }
      if (url === 'https://images.chesscomfiles.com/step2.png') {
        return new Response(null, {
          status: 301,
          headers: { Location: '/final/avatar.png' },
        });
      }
      if (url === 'https://images.chesscomfiles.com/final/avatar.png') {
        return new Response(pngBytes, {
          status: 200,
          headers: { 'Content-Type': 'image/png; charset=binary' },
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const res = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fwww.chess.com%2Favatar%2F1',
        { headers: { Origin: 'https://chesswrapped.com' } },
      ),
      { fetchFn: twoHopFetch as typeof fetch, rateLimit: false },
    );

    expect(res.status).toBe(200);
    expect(calls).toHaveLength(3);
    for (const c of calls) {
      expect(c.redirect).toBe('manual');
      expect(c.accept).not.toContain('image/svg+xml');
      expect(c.hasSignal).toBe(true);
    }
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'none'; sandbox");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(pngBytes);
  });

  it('rejects >2 redirects, missing Location, and redirects to disallowed hosts/ports/userinfo', async () => {
    const threeHopFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://images.chesscomfiles.com/loop.png' },
        }),
    );

    const tooManyRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
      ),
      { fetchFn: threeHopFetch as typeof fetch, rateLimit: false },
    );
    expect(tooManyRes.status).toBe(502);
    expect(threeHopFetch).toHaveBeenCalledTimes(3);

    const missingLocFetch = vi.fn(async () => new Response(null, { status: 302 }));
    const missingLocRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
      ),
      { fetchFn: missingLocFetch as typeof fetch, rateLimit: false },
    );
    expect(missingLocRes.status).toBe(502);

    const ssrfRedirectFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://127.0.0.1/admin' },
        }),
    );
    const ssrfRedirectRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
      ),
      { fetchFn: ssrfRedirectFetch as typeof fetch, rateLimit: false },
    );
    expect(ssrfRedirectRes.status).toBe(403);
    expect(ssrfRedirectFetch).toHaveBeenCalledTimes(1);

    const portRedirectFetch = vi.fn(
      async () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://images.chesscomfiles.com:9000/a.png' },
        }),
    );
    const portRedirectRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
      ),
      { fetchFn: portRedirectFetch as typeof fetch, rateLimit: false },
    );
    expect(portRedirectRes.status).toBe(403);
  });

  it('rejects image/svg+xml and non-raster MIME types with 502 while allowing raster types', async () => {
    expect(ALLOWED_AVATAR_MIME.has('image/svg+xml')).toBe(false);
    expect(ALLOWED_AVATAR_MIME.has('image/png')).toBe(true);
    expect(ALLOWED_AVATAR_MIME.has('image/jpeg')).toBe(true);
    expect(ALLOWED_AVATAR_MIME.has('image/webp')).toBe(true);
    expect(ALLOWED_AVATAR_MIME.has('image/gif')).toBe(true);
    expect(ALLOWED_AVATAR_MIME.has('image/avif')).toBe(true);

    for (const badMime of [
      'image/svg+xml',
      'image/svg+xml; charset=utf-8',
      'text/html',
      'application/pdf',
    ]) {
      const badFetch = vi.fn(
        async () =>
          new Response('<svg onload="alert(1)"></svg>', {
            status: 200,
            headers: { 'Content-Type': badMime },
          }),
      );
      const res = await handleAvatarProxyRequest(
        new Request(
          'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.svg',
        ),
        { fetchFn: badFetch as typeof fetch, rateLimit: false },
      );
      expect(res.status).toBe(502);
    }
  });

  it('enforces 2 MB cap via Content-Length, ReadableStream accumulation, and arrayBuffer fallback', async () => {
    // 1. Content-Length pre-check
    const clFetch = vi.fn(
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: {
            'Content-Type': 'image/png',
            'Content-Length': String(MAX_AVATAR_BYTES + 1),
          },
        }),
    );
    const clRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fhuge.png',
      ),
      { fetchFn: clFetch as typeof fetch, rateLimit: false },
    );
    expect(clRes.status).toBe(413);

    // 2. Streamed ReadableStream accumulation exceeding 2 MB without Content-Length
    let cancelled = false;
    const chunk = new Uint8Array(1024 * 1024); // 1 MB
    let emitted = 0;
    const hugeStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emitted < 5) {
          emitted += 1;
          controller.enqueue(chunk);
        } else {
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });
    const streamFetch = vi.fn(
      async () =>
        new Response(hugeStream, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
    );
    const streamRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fstream.png',
      ),
      { fetchFn: streamFetch as typeof fetch, rateLimit: false },
    );
    expect(streamRes.status).toBe(413);
    expect(cancelled).toBe(true);
    expect(emitted).toBeLessThan(5);

    // 3. Mock response without body stream using arrayBuffer() fallback
    const hugeBuf = new Uint8Array(MAX_AVATAR_BYTES + 64);
    const fallbackFetch = vi.fn(
      async () =>
        ({
          ok: true,
          status: 200,
          headers: new Headers({ 'Content-Type': 'image/png' }),
          body: null,
          arrayBuffer: async () => hugeBuf.buffer,
        }) as unknown as Response,
    );
    const fallbackRes = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fbuf.png',
      ),
      { fetchFn: fallbackFetch as typeof fetch, rateLimit: false },
    );
    expect(fallbackRes.status).toBe(413);
  });

  it('tightens CORS to allowed origins with Vary: Origin and omits ACAO for untrusted origins', async () => {
    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'https://chesswrapped.com' },
        }),
      ),
    ).toBe('https://chesswrapped.com');

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'http://localhost:5173' },
        }),
      ),
    ).toBe('http://localhost:5173');

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'http://127.0.0.1:4173' },
        }),
      ),
    ).toBe('http://127.0.0.1:4173');

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'https://chess-wrapped-preview.vercel.app' },
        }),
      ),
    ).toBe('https://chess-wrapped-preview.vercel.app');

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'https://evil.example' },
        }),
      ),
    ).toBeNull();

    const trustedPreflight = await handleAvatarProxyRequest(
      new Request('https://chesswrapped.com/api/avatar', {
        method: 'OPTIONS',
        headers: { Origin: 'https://chesswrapped.com' },
      }),
    );
    expect(trustedPreflight.status).toBe(204);
    expect(trustedPreflight.headers.get('Access-Control-Allow-Origin')).toBe(
      'https://chesswrapped.com',
    );
    expect(trustedPreflight.headers.get('Vary')).toBe('Origin');

    const untrustedPreflight = await handleAvatarProxyRequest(
      new Request('https://chesswrapped.com/api/avatar', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      }),
    );
    expect(untrustedPreflight.status).toBe(204);
    expect(untrustedPreflight.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(untrustedPreflight.headers.get('Vary')).toBe('Origin');

    const okFetch = vi.fn(
      async () =>
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
    );
    const untrustedGet = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
        { headers: { Origin: 'https://evil.example' } },
      ),
      { fetchFn: okFetch as typeof fetch, rateLimit: false },
    );
    expect(untrustedGet.status).toBe(200);
    expect(untrustedGet.headers.get('Access-Control-Allow-Origin')).toBeNull();
    expect(untrustedGet.headers.get('Vary')).toBe('Origin');
  });

  it('supports ALLOWED_CORS_ORIGINS from deps and env while ignoring wildcard * and invalid origins', async () => {
    const customOrigins =
      '*, invalid-url, http://insecure.example.com, https://staging.chesswrapped.org/path, https://partner.example.com';

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'https://staging.chesswrapped.org' },
        }),
        undefined,
        customOrigins,
      ),
    ).toBe('https://staging.chesswrapped.org');

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'https://partner.example.com' },
        }),
        undefined,
        ['https://partner.example.com'],
      ),
    ).toBe('https://partner.example.com');

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'http://insecure.example.com' },
        }),
        undefined,
        customOrigins,
      ),
    ).toBeNull();

    expect(
      resolveAllowedCorsOrigin(
        new Request('https://chesswrapped.com/api/avatar', {
          headers: { Origin: 'https://unlisted.example.com' },
        }),
        undefined,
        customOrigins,
      ),
    ).toBeNull();

    const prevEnv = process.env.ALLOWED_CORS_ORIGINS;
    process.env.ALLOWED_CORS_ORIGINS = '*, https://env-allowed.example.com';
    try {
      const okFetch = vi.fn(
        async () =>
          new Response(new Uint8Array([137, 80, 78, 71]), {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          }),
      );

      const allowedRes = await handleAvatarProxyRequest(
        new Request(
          'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
          { headers: { Origin: 'https://env-allowed.example.com' } },
        ),
        { fetchFn: okFetch as typeof fetch, rateLimit: false },
      );
      expect(allowedRes.status).toBe(200);
      expect(allowedRes.headers.get('Access-Control-Allow-Origin')).toBe(
        'https://env-allowed.example.com',
      );
      expect(allowedRes.headers.get('Vary')).toBe('Origin');

      const wildcardOriginAttempt = await handleAvatarProxyRequest(
        new Request(
          'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
          { headers: { Origin: '*' } },
        ),
        { fetchFn: okFetch as typeof fetch, rateLimit: false },
      );
      expect(wildcardOriginAttempt.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(wildcardOriginAttempt.headers.get('Vary')).toBe('Origin');

      const unlistedAttempt = await handleAvatarProxyRequest(
        new Request(
          'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
          { headers: { Origin: 'https://unlisted.example.com' } },
        ),
        { fetchFn: okFetch as typeof fetch, rateLimit: false },
      );
      expect(unlistedAttempt.headers.get('Access-Control-Allow-Origin')).toBeNull();
      expect(unlistedAttempt.headers.get('Vary')).toBe('Origin');
    } finally {
      if (prevEnv === undefined) {
        delete process.env.ALLOWED_CORS_ORIGINS;
      } else {
        process.env.ALLOWED_CORS_ORIGINS = prevEnv;
      }
    }
  });

  it('enforces per-IP rate limit of 60 req/60s returning 429 + Retry-After', async () => {
    const okFetch = vi.fn(
      async () =>
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        }),
    );
    const now = 1_700_000_000_000;
    const clientIp = '203.0.113.77';

    for (let i = 0; i < 60; i++) {
      const res = await handleAvatarProxyRequest(
        new Request(
          'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
          { headers: { 'x-forwarded-for': clientIp, Origin: 'https://chesswrapped.com' } },
        ),
        { fetchFn: okFetch as typeof fetch, nowFn: () => now },
      );
      expect(res.status).toBe(200);
    }

    const blocked = await handleAvatarProxyRequest(
      new Request(
        'https://chesswrapped.com/api/avatar?url=https%3A%2F%2Fimages.chesscomfiles.com%2Fa.png',
        { headers: { 'x-forwarded-for': clientIp, Origin: 'https://chesswrapped.com' } },
      ),
      { fetchFn: okFetch as typeof fetch, nowFn: () => now },
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(blocked.headers.get('Access-Control-Allow-Origin')).toBe('https://chesswrapped.com');
  });
});

describe('P0-M3: Safe External Links (isSafeHttpUrl & Slide5HighsLows)', () => {
  afterEach(() => {
    cleanup();
  });

  it('allows only http: and https: URLs', () => {
    expect(isSafeHttpUrl('https://lichess.org/abcdef12')).toBe(true);
    expect(isSafeHttpUrl('http://www.chess.com/game/live/123')).toBe(true);
    expect(isSafeHttpUrl('  https://www.chess.com/game/live/123  ')).toBe(true);

    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('JAVASCRIPT:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeHttpUrl('vbscript:msgbox(1)')).toBe(false);
    expect(isSafeHttpUrl('#')).toBe(false);
    expect(isSafeHttpUrl('/relative/path')).toBe(false);
    expect(isSafeHttpUrl('')).toBe(false);
    expect(isSafeHttpUrl(null)).toBe(false);
    expect(isSafeHttpUrl(undefined)).toBe(false);
  });

  it('blocks unsafe javascript:/data: URLs on Slide5HighsLows Inspect Crime Scene link', () => {
    const base = structuredClone(getSampleLegendById('hikaru')!.stats);
    base.fastestCollapse = {
      moves: 10,
      oppName: 'Attacker',
      platform: 'chesscom',
      timeClass: 'blitz',
      url: 'javascript:alert(1)',
    };

    const { rerender } = render(createElement(Slide5HighsLows, { stats: base }));
    expect(screen.queryByTestId('inspect-crime-scene-link')).toBeNull();

    base.fastestCollapse = {
      ...base.fastestCollapse,
      url: 'data:text/html,<script>alert(1)</script>',
    };
    rerender(createElement(Slide5HighsLows, { stats: base }));
    expect(screen.queryByTestId('inspect-crime-scene-link')).toBeNull();

    base.fastestCollapse = {
      ...base.fastestCollapse,
      url: 'https://www.chess.com/game/live/123456',
    };
    rerender(createElement(Slide5HighsLows, { stats: base }));
    expect(screen.getByTestId('inspect-crime-scene-link')).toHaveAttribute(
      'href',
      'https://www.chess.com/game/live/123456',
    );
  });
});
