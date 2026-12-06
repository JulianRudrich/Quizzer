import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { Env } from './env';
import { errorHandler, sendError } from './http/errors';
import { isSpaNavigation, registerSpa } from './http/static';
import { healthRoutes } from './routes/health';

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

export async function buildApp(env: Env) {
  const app = Fastify({
    logger: loggerOptions(env),
    trustProxy: env.TRUST_PROXY,
    bodyLimit: 1024 * 1024,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(errorHandler);

  await app.register(healthRoutes, { prefix: '/api', env });

  const serveSpa = env.WEB_DIST_DIR !== undefined;
  if (env.WEB_DIST_DIR !== undefined) await registerSpa(app, env.WEB_DIST_DIR);

  app.setNotFoundHandler((request, reply) => {
    if (serveSpa && isSpaNavigation(request)) {
      // Client-side routes (e.g. /play/AB12 after a reload) all boot the SPA.
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    }
    return sendError(reply, 404, 'NOT_FOUND', 'Not found');
  });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
