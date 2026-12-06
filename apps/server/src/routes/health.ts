import { HealthResponse } from '@quizzer/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Env } from '../env';

export const healthRoutes: FastifyPluginAsyncZod<{ env: Env }> = async (app, { env }) => {
  app.get('/health', { schema: { response: { 200: HealthResponse } } }, async () => ({
    ok: true as const,
    appName: env.APP_NAME,
  }));
};
