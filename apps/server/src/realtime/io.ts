import type { ClientToServerEvents, ServerToClientEvents } from '@quizzer/shared';
import type { FastifyInstance } from 'fastify';
import { Server, type Socket } from 'socket.io';
import type { CookieSettings } from '../auth/cookies';
import type { SessionStore, SessionUser } from '../auth/sessions';

export interface SocketData {
  user: SessionUser;
}

type NoEvents = Record<string, never>;
export type AppServer = Server<ClientToServerEvents, ServerToClientEvents, NoEvents, SocketData>;
export type AppSocket = Socket<ClientToServerEvents, ServerToClientEvents, NoEvents, SocketData>;

export const userRoom = (userId: string) => `user:${userId}`;
export const sessionRoom = (tokenHash: Buffer) => `session:${tokenHash.toString('hex')}`;

export interface SocketServerOptions {
  sessions: SessionStore;
  cookies: CookieSettings;
  /** The app's public origin; browsers connecting from elsewhere are refused. */
  allowedOrigin: string;
  now: () => Date;
}

/**
 * Socket.IO on the app's HTTP server. Connections authenticate like REST calls: with the
 * session cookie, or with `auth.token` for clients without cookies (a future Activity).
 */
export function createSocketServer(app: FastifyInstance, options: SocketServerOptions): AppServer {
  const io: AppServer = new Server(app.server, {
    path: '/socket.io',
    serveClient: false,
    maxHttpBufferSize: 64 * 1024,
    // Same rule as the REST origin guard: browsers mark cross-site requests, and requests
    // without an Origin (non-browser clients) carry no ambient cookies.
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const crossSite =
        (origin !== undefined && origin !== options.allowedOrigin) ||
        req.headers['sec-fetch-site'] === 'cross-site';
      callback(null, !crossSite);
    },
  });

  io.use((socket, next) => {
    const cookies = app.parseCookie(socket.request.headers.cookie ?? '');
    const auth = socket.handshake.auth as { token?: unknown };
    const token =
      cookies[options.cookies.session] ?? (typeof auth.token === 'string' ? auth.token : undefined);
    if (!token) return next(new Error('UNAUTHENTICATED'));
    options.sessions.resolve(token, options.now()).then(
      (resolved) => {
        if (!resolved) return next(new Error('UNAUTHENTICATED'));
        socket.data.user = resolved.user;
        // Rooms to reach all connections of a user or a session (e.g. to end them on logout).
        void socket.join([userRoom(resolved.user.id), sessionRoom(resolved.tokenHash)]);
        next();
      },
      (err: unknown) => {
        app.log.error({ err }, 'socket authentication failed');
        next(new Error('INTERNAL'));
      },
    );
  });

  // Before the HTTP server closes: open WebSockets would otherwise keep it alive.
  app.addHook('preClose', async () => {
    await io.close();
  });

  return io;
}
