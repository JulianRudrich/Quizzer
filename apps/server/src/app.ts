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
import { discordSettings, type Env, mediaSigningSecret, publicOrigin } from './env';
import { GameService } from './games/service';
import { errorHandler, sendError } from './http/errors';
import { originGuard } from './http/origin';
import { isSpaNavigation, registerSpa } from './http/static';
import { MediaService } from './media/service';
import { MediaSigner } from './media/signing';
import { MediaStorage } from './media/storage';
import { YoutubeInspector } from './media/youtube';
import { QuizService } from './quizzes/service';
import { type GameClock, systemClock } from './realtime/clock';
import { GameHub } from './realtime/gameHub';
import { createSocketServer, sessionRoom } from './realtime/io';
import { QuizEditorHub } from './realtime/quizEditor';
import { gameRoutes } from './routes/games';
import { healthRoutes } from './routes/health';
import { mediaFileRoutes, mediaUploadRoutes, youtubeRoutes } from './routes/media';
import { meRoutes } from './routes/me';
import { quizRoutes } from './routes/quizzes';
import { statsRoutes } from './routes/stats';
import { StatsService } from './stats/service';

const DAY_MS = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;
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

  const storage = new MediaStorage(env.MEDIA_DIR);
  await storage.init();
  const signer = new MediaSigner(mediaSigningSecret(env));
  const media = new MediaService({
    db: database.db,
    storage,
    signer,
    tools: { ffmpeg: env.FFMPEG_PATH, ffprobe: env.FFPROBE_PATH },
    quotaBytes: env.MEDIA_QUOTA_MB * MB,
    now,
    log: app.log,
  });
  media.onSettled((mediaId) => quizzes.refreshPlayable(mediaId));

  const games = new GameService(database.db, now);
  const stats = new StatsService(database.db, signer, now);
  const gameHub = new GameHub(
    games,
    deps.gameClock ?? systemClock(now),
    signer,
    app.log,
    (images) => media.prepareReveals(images),
  );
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
      await api.register(quizRoutes, { quizzes, editor, media });
      await api.register(mediaUploadRoutes, { media });
      await api.register(youtubeRoutes, {
        youtube: new YoutubeInspector(() => now().getTime(), deps.fetch),
      });
      await api.register(gameRoutes, { games });
      await api.register(statsRoutes, { stats });
    },
    { prefix: '/api' },
  );
  await app.register(mediaFileRoutes, { media, signer, now });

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

  // Uploads a restart interrupted are processed again.
  const resumed = await media.resume();
  if (resumed > 0) app.log.info({ count: resumed }, 'resuming media processing');

  app.addHook('onClose', async () => {
    clearInterval(purgeTimer);
    // Socket.IO is closed by now (preClose); every open game is written as it is.
    await gameHub.close();
    await media.close();
    // A database handed in by the caller (tests) is closed by the caller.
    if (!deps.database) await database.close();
  });

  return Object.assign(app, { io, gameHub, media });
}

export type App = Awaited<ReturnType<typeof buildApp>>;
