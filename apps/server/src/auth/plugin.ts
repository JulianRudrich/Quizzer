import type { FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { HttpError } from '../http/httpError';
import { type CookieSettings, clearSessionCookie, setSessionCookie } from './cookies';
import type { SessionStore, SessionUser } from './sessions';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    session: { tokenHash: Buffer } | null;
  }
}

export interface AuthPluginOptions {
  sessions: SessionStore;
  cookies: CookieSettings;
  now: () => Date;
}

function bearerToken(header: string | undefined): string | undefined {
  const match = header?.match(/^Bearer ([A-Za-z0-9_-]+)$/);
  return match?.[1];
}

/**
 * Resolves the session for API requests from the session cookie or, for clients that cannot
 * use cookies (a future Discord Activity), from an `Authorization: Bearer` header.
 */
export const authPlugin = fp<AuthPluginOptions>(
  async (app, { sessions, cookies, now }) => {
    app.decorateRequest('user', null);
    app.decorateRequest('session', null);

    app.addHook('onRequest', async (request, reply) => {
      // Static assets and media never need the session; skip the database round trip.
      if (!request.url.startsWith('/api/')) return;
      const cookieToken = request.cookies[cookies.session];
      const token = cookieToken ?? bearerToken(request.headers.authorization);
      if (!token) return;

      const resolved = await sessions.resolve(token, now());
      if (!resolved) {
        if (cookieToken) clearSessionCookie(reply, cookies);
        return;
      }
      request.user = resolved.user;
      request.session = { tokenHash: resolved.tokenHash };
      if (resolved.refreshed && cookieToken) {
        setSessionCookie(reply, cookies, cookieToken, resolved.expiresAt);
      }
    });
  },
  { name: 'quizzer-auth', dependencies: ['@fastify/cookie'] },
);

/** Returns the logged-in user or fails the request with 401. */
export function requireUser(request: FastifyRequest): SessionUser {
  if (!request.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Login required');
  return request.user;
}
