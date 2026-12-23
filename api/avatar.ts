import { handleAvatarProxyRequest } from '../src/edge/avatarHandler.js';

export const config = {
  runtime: 'edge',
};

export default async function handler(req: Request): Promise<Response> {
  return handleAvatarProxyRequest(req, {
    upstashUrl: process.env.UPSTASH_REDIS_REST_URL,
    upstashToken: process.env.UPSTASH_REDIS_REST_TOKEN,
    siteUrl: process.env.SITE_URL,
    allowedCorsOrigins: process.env.ALLOWED_CORS_ORIGINS,
  });
}
