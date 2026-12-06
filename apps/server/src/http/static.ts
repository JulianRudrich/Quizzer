import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** Paths the SPA must never answer: API, websocket, media and hashed assets get a real 404. */
const NON_SPA_PREFIXES = ['/api/', '/socket.io/', '/m/', '/assets/'];

export function isSpaNavigation(request: FastifyRequest): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const path = request.url.split('?', 1)[0] ?? '/';
  if (NON_SPA_PREFIXES.some((prefix) => path.startsWith(prefix))) return false;
  // `/play/AB12` is a route, `/robots.txt` is a (missing) file.
  return !/\.[a-z0-9]+$/i.test(path);
}

/** Serves the built single-page app from `root` (registered at the root context). */
export async function registerSpa(app: FastifyInstance, root: string) {
  await app.register(fastifyStatic, {
    root: resolve(root),
    wildcard: false,
    index: ['index.html'],
    setHeaders(reply, path) {
      // Hashed build assets can be cached forever; everything else must be revalidated.
      const immutable = path.includes('/assets/');
      reply.header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
}
