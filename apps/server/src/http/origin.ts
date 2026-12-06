import type { FastifyReply, FastifyRequest } from 'fastify';
import { sendError } from './errors';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Rejects state-changing requests that a browser marks as cross-site. Together with
 * SameSite=Lax cookies this closes CSRF; requests without an Origin (curl, server-to-server)
 * carry no ambient browser credentials and pass.
 */
export function originGuard(allowedOrigin: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (SAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    const fetchSite = request.headers['sec-fetch-site'];
    if ((origin !== undefined && origin !== allowedOrigin) || fetchSite === 'cross-site') {
      return sendError(reply, 403, 'FORBIDDEN', 'Cross-site request blocked');
    }
  };
}
