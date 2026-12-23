import { getDefaultSeasonYear } from '../src/config/season.js';

export default {
  async fetch(req: Request): Promise<Response> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return new Response(
        JSON.stringify({
          ok: false,
          status: 405,
          error: 'Method Not Allowed',
        }),
        {
          status: 405,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            Allow: 'GET, HEAD',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        },
      );
    }

    const body = {
      ok: true,
      status: 'healthy',
      service: 'chess-wrapped',
      timestamp: new Date().toISOString(),
      defaultSeasonYear: getDefaultSeasonYear(),
      cacheConfigured: Boolean(
        process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN,
      ),
    };

    return new Response(req.method === 'HEAD' ? null : JSON.stringify(body), {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};
