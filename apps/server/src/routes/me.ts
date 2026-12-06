import { MeResponse } from '@quizzer/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireUser } from '../auth/plugin';
import { toUserDto } from '../auth/users';

export const meRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get('/me', { schema: { response: { 200: MeResponse } } }, async (request) => ({
    user: toUserDto(requireUser(request)),
  }));
};
