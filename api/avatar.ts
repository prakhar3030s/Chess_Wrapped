import { handleAvatarProxyRequest } from '../src/edge/avatarHandler.js';

export const config = {
  runtime: 'edge',
};

export default async function handler(req: Request): Promise<Response> {
  return handleAvatarProxyRequest(req);
}
