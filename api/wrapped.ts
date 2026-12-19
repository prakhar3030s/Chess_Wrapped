import { createMemoryCacheStore, createUpstashCacheStore } from '../src/edge/cacheStore.js';
import { handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';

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

export default async function handler(req: Request): Promise<Response> {
  return handleWrappedEdgeRequest(req, { cache: getCacheStore() });
}
