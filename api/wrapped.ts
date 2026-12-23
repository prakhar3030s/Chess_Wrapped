import {
  createMemoryCacheStore,
  createUpstashCacheStore,
  type EdgeCacheStore,
} from '../src/edge/cacheStore.js';
import { handleWrappedEdgeRequest } from '../src/edge/wrappedHandler.js';

const fallbackCache = createMemoryCacheStore();
let cachedUpstash: { key: string; store: EdgeCacheStore } | null = null;

function getCacheStore(url?: string, token?: string): EdgeCacheStore {
  if (url && token) {
    const key = `${url}\0${token}`;
    if (!cachedUpstash || cachedUpstash.key !== key) {
      cachedUpstash = {
        key,
        store: createUpstashCacheStore(url, token),
      };
    }
    return cachedUpstash.store;
  }
  return fallbackCache;
}

export default {
  async fetch(req: Request): Promise<Response> {
    const upstashUrl = process.env.UPSTASH_REDIS_REST_URL;
    const upstashToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    return handleWrappedEdgeRequest(req, {
      cache: getCacheStore(upstashUrl, upstashToken),
      upstashUrl,
      upstashToken,
    });
  },
};
