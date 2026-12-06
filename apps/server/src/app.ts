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
import { errorHandler, sendError } from './http/errors';
import { originGuard } from './http/origin';
import { isSpaNavigation, registerSpa } from './http/static';
import { QuizService } from './quizzes/service';
import { createSocketServer, sessionRoom } from './realtime/io';
import { QuizEditorHub } from './realtime/quizEditor';
import { healthRoutes } from './routes/health';
import { meRoutes } from './routes/me';
import { quizRoutes } from './routes/quizzes';

const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 60 * 60 * 1000;
/** Deduplication state of an editor is kept this long after its last edit. */
const EDIT_CLIENT_TTL_MS = 30 * DAY_MS;

/** Collaborators that tests replace (database, outgoing HTTP, clock). */
export interface AppDeps {
  database?: Database;
  fetch?: typeof fetch;
  now?: () => Date;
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
  io.on('connection', (socket) => editor.register(socket));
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
  }, PURGE_INTERVAL_MS);
  purgeTimer.unref();

  app.addHook('onClose', async () => {
    clearInterval(purgeTimer);
    // A database handed in by the caller (tests) is closed by the caller.
    if (!deps.database) await database.close();
  });

  return Object.assign(app, { io });
}

export type App = Awaited<ReturnType<typeof buildApp>>;
