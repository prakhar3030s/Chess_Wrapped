import { createMemoryCacheStore, createUpstashCacheStore } from '../src/edge/cacheStore.js';
import { handleOgEdgeRequest } from '../src/edge/ogHandler.js';

export const config = {
  runtime: 'edge',
};

const fallbackCache = createMemoryCacheStore();

function getCacheStore() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    return createUpstashCacheStore(url, token);
  }
  return fallbackCache;
}

// Note: Swap renderOgCardSvg in src/edge/ogHandler.ts for Satori / @vercel/og
// if PNG rasterization is required for older social crawlers.
export default async function handler(req: Request): Promise<Response> {
  return handleOgEdgeRequest(req, { cache: getCacheStore() });
}
