# Chess Wrapped

Client-first chess season forensics, interactive story recaps, Bento poster exports, and 2-player rivalry comparisons for Chess.com and Lichess players.

---

## Overview & Key Features

- **Client-Side Web Worker Forensics:** Game fetching and statistical analysis run inside a dedicated Web Worker (`src/workers/forensics.worker.ts`) directly from the browser, keeping user-initiated requests off shared server IPs while caching compact summaries locally for 24 hours.
- **7-Slide Interactive Story:** Keyboard- and tap-navigable year-in-review story (`Slide1Identity` through `Slide7Archetype`) covering volume, distance/time spent, time-control DNA, opening habits, highs/lows, tilt diagnosis, and player archetype.
- **10 Bento Themes Across 5 Layout Archetypes:** Instant theme switching across `brutalist-bento`, `pop-bento`, `hero-grid`, `editorial-poster`, and `carbon-glass` layouts with `1:1` and `9:16` client-side PNG export and QR share links.
- **2-Player Rivalry Mode:** Head-to-head season comparisons, shared-opponent tracking, Elo trajectories, and exportable Rivalry posters.
- **Hardened Vercel API Surface:**
  - `GET /api/wrapped` (Node.js serverless): Optional server-side aggregation & SSE progress stream with strict handle/season validation, Upstash Redis caching, and per-IP rate limiting.
  - `GET /api/avatar` (Edge runtime): SSRF-hardened raster avatar proxy (`image/png`, `jpeg`, `webp`, `gif`, `avif` only; redirect hop cap; 2 MB limit; origin-restricted CORS).
  - `GET /api/og` (Node.js serverless): Raster `1200×630` PNG Open Graph card renderer powered by `satori` + `@resvg/resvg-js` with bundled `@fontsource` fonts and `public/og-default.png` fallback.
  - `GET /api/health` (Node.js serverless): Lightweight operational health check reporting service status and cache configuration state.

---

## Local Development Setup

### Prerequisites

- **Node.js 22+** (LTS) and **npm**

### Install & Run

```bash
npm ci
cp .env.example .env.local
npm run dev
```

All variables in `.env.example` are optional for local development—the SPA defaults to `https://chesswrapped.com`, dynamically selects the current UTC season year (`>= 2025`), and uses in-memory fallbacks when Upstash credentials are unset.

---

## Verification Commands

Run the full quality and build gate locally:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
npm run build
npm audit --audit-level=low
```

Notes:

- `npm run typecheck` checks all four TypeScript projects: `tsconfig.app.json` (browser SPA), `tsconfig.node.json` (build/test config), `tsconfig.api.json` (`api/`, `scripts/`, `src/edge/` under `NodeNext`), and `tsconfig.test.json` (`src/` + `tests/`).
- `npm run format` auto-formats all matched files with Prettier.

---

## Legend Pre-Bake Commands

Legend cards on the home screen are pre-baked into `src/data/legendsSnapshot.ts` (clearly labeled as `DEMO SNAPSHOT` / illustrative data when generated offline):

```bash
# Generate deterministic offline demo snapshots (no external network required)
npm run prebake:legends

# Fetch live Chess.com / Lichess archives to refresh legend snapshots from real APIs
npm run prebake:legends:live
```

---

## Vercel Deployment & Live Staging Runbook

### Runtime & Function Configuration

Defined in `vercel.json`:

- **Node.js Serverless Runtime** (`export default { async fetch(req: Request) }`):
  - `/api/wrapped` (`maxDuration: 30`)
  - `/api/og` (`includeFiles: "node_modules/@fontsource/*/files/*-latin-*.woff"`)
  - `/api/health`
- **Vercel Edge Runtime** (`export const config = { runtime: 'edge' }`):
  - `/api/avatar`

### Environment Variables in Vercel

Configure these in **Vercel Project Settings → Environment Variables** (see `.env.example` for details):

1. `VITE_SITE_URL` and `SITE_URL` set to your production origin (e.g., `https://chesswrapped.com`).
2. `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for shared `/api/wrapped` and `/api/og` caching plus distributed rate limiting.
3. Optional: `VITE_SENTRY_DSN`, `VITE_DEFAULT_SEASON_YEAR`, `DEFAULT_SEASON_YEAR`, and `ALLOWED_CORS_ORIGINS`.

### Post-Deploy Staging Verification Checklist

1. **Health & Security Headers:** Verify `GET /api/health` returns `200 OK` and response headers on `/` and `/api/*` include `Strict-Transport-Security`, `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, and `X-Frame-Options: DENY`.
2. **Upstash Cache Hit Check:** Request `/api/wrapped?cc=<handle>&y=<year>` twice and confirm the second response returns `X-Chess-Wrapped-Cache: HIT`.
3. **Raster OG Card & Link Preview Debuggers:**
   - Confirm `GET /api/og?cc=<handle>&y=<year>` returns `Content-Type: image/png` with `1200×630` dimensions.
   - Test shared URLs in X (Twitter) Card Validator, Discord embed preview, LinkedIn Post Inspector, and Slack unfurler.
4. **Avatar Proxy Verification:** Confirm `/api/avatar?url=...` proxies valid Chess.com/Lichess raster images and rejects non-allowlisted hosts, ports, userinfo, and SVG responses.
5. **Responsive Viewport Sweep:** Manually inspect Home, Story, Bento Studio, Rivalry, Privacy/Terms modals, and PNG exports at `320px`, `375px`, `768px`, and `1440px` widths for zero horizontal overflow or clipped controls.

---

## Non-Affiliation Notice

Chess Wrapped is an independent community project and is **not** affiliated with, endorsed by, or sponsored by **Chess.com** or **Lichess.org**. All player data is fetched on demand from public APIs and remains the property of its respective platform and players.
