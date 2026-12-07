import { CreateGameBody, CreateGameResponse, GameListResponse } from '@quizzer/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireUser } from '../auth/plugin';
import type { GameService } from '../games/service';
import { HttpError } from '../http/httpError';

export interface GameRoutesOptions {
  games: GameService;
}

export const gameRoutes: FastifyPluginAsyncZod<GameRoutesOptions> = async (app, { games }) => {
  app.get('/games', { schema: { response: { 200: GameListResponse } } }, async (request) => {
    requireUser(request);
    return { games: await games.listOpen() };
  });

  /** Opens a lobby (201), or answers with the quiz's game that is already open (200). */
  app.post(
    '/games',
    {
      schema: {
        body: CreateGameBody,
        response: { 200: CreateGameResponse, 201: CreateGameResponse },
      },
    },
    async (request, reply) => {
      const result = await games.create(requireUser(request).id, request.body.quizId);
      if (!result.ok) {
        switch (result.code) {
          case 'NOT_FOUND':
            throw new HttpError(404, 'NOT_FOUND', 'Quiz not found');
          case 'FORBIDDEN':
            throw new HttpError(403, 'FORBIDDEN', 'Only authors can host their quiz');
          case 'NOT_PLAYABLE':
            throw new HttpError(409, 'NOT_PLAYABLE', 'The quiz does not pass the play check');
        }
      }
      return reply.code(result.created ? 201 : 200).send({ game: result.game });
    },
  );
};
