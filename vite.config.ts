import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function devApiProxyPlugin(): Plugin {
  return {
    name: 'chess-wrapped-dev-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        if (rawUrl !== '/api' && !rawUrl.startsWith('/api/') && !rawUrl.startsWith('/api?')) {
          next();
          return;
        }

        const host = req.headers.host || 'localhost:5173';
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(rawUrl, `http://${host}`);
        } catch {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Invalid request URL.' }));
          return;
        }

        try {
          if (parsedUrl.pathname === '/api/avatar') {
            const mod = (await server.ssrLoadModule('/src/edge/avatarHandler.ts')) as {
              handleAvatarProxyRequest: (
                request: Request,
                deps?: Record<string, unknown>,
              ) => Promise<Response>;
            };
            const headers = new Headers();
            for (const [key, value] of Object.entries(req.headers)) {
              if (typeof value === 'string') {
                headers.set(key, value);
              } else if (Array.isArray(value)) {
                headers.set(key, value.join(', '));
              }
            }
            const method = req.method || 'GET';
            const webReq = new Request(parsedUrl.toString(), { method, headers });
            const webRes = await mod.handleAvatarProxyRequest(webReq, {
              upstashUrl: process.env.UPSTASH_REDIS_REST_URL,
              upstashToken: process.env.UPSTASH_REDIS_REST_TOKEN,
              siteUrl: process.env.SITE_URL,
              allowedCorsOrigins: process.env.ALLOWED_CORS_ORIGINS,
              rateLimit: false,
            });

            res.statusCode = webRes.status;
            webRes.headers.forEach((value, key) => {
              res.setHeader(key, value);
            });
            const body = Buffer.from(await webRes.arrayBuffer());
            if (body.length > 0 && method !== 'HEAD' && webRes.status !== 204) {
              res.end(body);
            } else {
              res.end();
            }
            return;
          }

          if (parsedUrl.pathname === '/api/health') {
            const mod = (await server.ssrLoadModule('/api/health.ts')) as {
              default: { fetch: (request: Request) => Promise<Response> };
            };
            const method = req.method || 'GET';
            const webReq = new Request(parsedUrl.toString(), { method });
            const webRes = await mod.default.fetch(webReq);
            res.statusCode = webRes.status;
            webRes.headers.forEach((value, key) => {
              res.setHeader(key, value);
            });
            const body = Buffer.from(await webRes.arrayBuffer());
            if (body.length > 0 && method !== 'HEAD' && webRes.status !== 204) {
              res.end(body);
            } else {
              res.end();
            }
            return;
          }

          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: `API route "${parsedUrl.pathname}" is not served by vite dev. Use "vercel dev" for full serverless API routes.`,
            }),
          );
        } catch (err) {
          res.statusCode = 502;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Local dev API handler failed.',
            }),
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), devApiProxyPlugin()],
  worker: {
    format: 'es',
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
          qrcode: ['qrcode'],
        },
      },
    },
  },
});
