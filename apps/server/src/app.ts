import fastifyCookie from '@fastify/cookie';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { cookieSettings } from './auth/cookies';
import { DiscordClient } from './auth/discord';
import { authPlugin } from './auth/plugin';
import { authRoutes } from './auth/routes';
import { SessionStore } from './auth/sessions';
import { createDatabase, type Database } from './db/client';
import { discordSettings, type Env, publicOrigin } from './env';
import { GameService } from './games/service';
import { errorHandler, sendError } from './http/errors';
import { originGuard } from './http/origin';
import { isSpaNavigation, registerSpa } from './http/static';
import { QuizService } from './quizzes/service';
import { type GameClock, systemClock } from './realtime/clock';
import { GameHub } from './realtime/gameHub';
import { createSocketServer, sessionRoom } from './realtime/io';
import { QuizEditorHub } from './realtime/quizEditor';
import { gameRoutes } from './routes/games';
import { healthRoutes } from './routes/health';
import { meRoutes } from './routes/me';
import { quizRoutes } from './routes/quizzes';

const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;
/** Deduplication state of an editor is kept this long after its last edit. */
const EDIT_CLIENT_TTL_MS = 30 * DAY_MS;
/** Open games without any change for this long are ended. */
const ABANDONED_GAME_MS = DAY_MS;

/** Collaborators that tests replace (database, outgoing HTTP, clocks). */
export interface AppDeps {
  database?: Database;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Time and timers of game rooms; defaults to the real clock (via `now`). */
  gameClock?: GameClock;
}

function loggerOptions(env: Env): FastifyServerOptions['logger'] {
  if (env.NODE_ENV === 'test') return false;
  if (env.NODE_ENV === 'development') {
    return {
      level: env.LOG_LEVEL,
      transport: {
        target: 'pino-pretty',
        options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname', singleLine: true },
      },
    };
  }
  return { level: env.LOG_LEVEL };
}

export async function buildApp(env: Env, deps: AppDeps = {}) {
  const database = deps.database ?? createDatabase(env.DATABASE_URL);
  const now = deps.now ?? (() => new Date());

  const app = Fastify({
    logger: loggerOptions(env),
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);
  app.addHook('onRequest', originGuard(publicOrigin(env)));

  const cookies = cookieSettings(env);
  const sessions = new SessionStore(database.db, env.SESSION_TTL_DAYS * DAY_MS);
  const discordConfig = discordSettings(env);
  const discord = discordConfig ? new DiscordClient(discordConfig, deps.fetch) : null;

  await app.register(fastifyCookie);
  await app.register(authPlugin, { sessions, cookies, now });

  const io = createSocketServer(app, {
    sessions,
    cookies,
    allowedOrigin: publicOrigin(env),
    now,
  });
  const quizzes = new QuizService(database.db, now);
  const editor = new QuizEditorHub(io, quizzes, app.log);
  const games = new GameService(database.db, now);
  const gameHub = new GameHub(games, deps.gameClock ?? systemClock(now), app.log);
  io.on('connection', (socket) => {
    editor.register(socket);
    gameHub.register(socket);
  });
  // A logged-out session must not keep live connections.
  const endSession = (tokenHash: Buffer) => io.in(sessionRoom(tokenHash)).disconnectSockets(true);

  await app.register(
    async (api) => {
      await api.register(healthRoutes, { env });
      await api.register(authRoutes, {
        env,
        db: database.db,
        sessions,
        cookies,
        discord,
        now,
        endSession,
      });
      await api.register(meRoutes);
      await api.register(quizRoutes, { quizzes, editor });
      await api.register(gameRoutes, { games });
    },
    { prefix: '/api' },
  );

  const serveSpa = env.WEB_DIST_DIR !== undefined;
  if (env.WEB_DIST_DIR !== undefined) await registerSpa(app, env.WEB_DIST_DIR);

  app.setNotFoundHandler((request, reply) => {
    if (serveSpa && isSpaNavigation(request)) {
      // Client-side routes (e.g. /play/AB12 after a reload) all boot the SPA.
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    }
    return sendError(reply, 404, 'NOT_FOUND', 'Not found');
  });

  const purgeTimer = setInterval(() => {
    sessions.purgeExpired(now()).then(
      (count) => count > 0 && app.log.info({ count }, 'purged expired sessions'),
      (err: unknown) => app.log.warn({ err }, 'session purge failed'),
    );
    quizzes
      .purgeEditClients(new Date(now().getTime() - EDIT_CLIENT_TTL_MS))
      .catch((err: unknown) => app.log.warn({ err }, 'editor state purge failed'));
    gameHub.endAbandoned(new Date(now().getTime() - ABANDONED_GAME_MS)).then(
      (count) => count > 0 && app.log.info({ count }, 'ended abandoned games'),
      (err: unknown) => app.log.warn({ err }, 'ending abandoned games failed'),
    );
    void gameHub.closeIdleRooms();
  }, PURGE_INTERVAL_MS);
  purgeTimer.unref();

  app.addHook('onClose', async () => {
    clearInterval(purgeTimer);
    // Socket.IO is closed by now (preClose); every open game is written as it is.
    await gameHub.close();
    // A database handed in by the caller (tests) is closed by the caller.
    if (!deps.database) await database.close();
  });

  return Object.assign(app, { io, gameHub });
}

export type App = Awaited<ReturnType<typeof buildApp>>;
