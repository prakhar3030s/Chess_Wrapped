import { CHESS_WRAPPED_USER_AGENT } from './cacheStore.js';

export const ALLOWED_AVATAR_HOSTS: ReadonlySet<string> = new Set([
  'images.chesscomfiles.com',
  'www.chess.com',
  'lichess1.org',
  'lichess.org',
]);

export interface AvatarProxyDeps {
  fetchFn?: typeof fetch;
}

export function validateAvatarTargetUrl(
  rawUrl: string | null,
): { ok: true; url: URL } | { ok: false; status: number; error: string } {
  if (!rawUrl || !rawUrl.trim()) {
    return { ok: false, status: 400, error: 'Missing required ?url= query parameter.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, status: 400, error: 'Invalid avatar URL.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, status: 403, error: 'Only HTTPS avatar URLs are allowed.' };
  }

  if (!ALLOWED_AVATAR_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, status: 403, error: `Avatar host "${parsed.hostname}" is not allowed.` };
  }

  return { ok: true, url: parsed };
}

export async function handleAvatarProxyRequest(
  req: Request,
  deps: AvatarProxyDeps = {},
): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Max-Age': '86400',
      },
    });
  }

  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method Not Allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8', Allow: 'GET, OPTIONS' },
    });
  }

  const reqUrl = new URL(req.url);
  const validated = validateAvatarTargetUrl(reqUrl.searchParams.get('url'));
  if (!validated.ok) {
    return new Response(JSON.stringify({ error: validated.error }), {
      status: validated.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  const fetchFn = deps.fetchFn ?? fetch;
  let upstream: Response;
  try {
    upstream = await fetchFn(validated.url.toString(), {
      headers: {
        'User-Agent': CHESS_WRAPPED_USER_AGENT,
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/svg+xml,*/*;q=0.8',
      },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Failed to reach upstream avatar host.' }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  if (!upstream.ok) {
    return new Response(JSON.stringify({ error: `Upstream returned ${upstream.status}.` }), {
      status: upstream.status === 404 ? 404 : 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  const contentType = (upstream.headers.get('Content-Type') ?? '').toLowerCase();
  if (!contentType.startsWith('image/')) {
    return new Response(JSON.stringify({ error: 'Upstream resource is not an image.' }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      },
    });
  }

  const body = await upstream.arrayBuffer();
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
