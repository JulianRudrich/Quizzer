import {
  HistoryGameResponse,
  HistoryListQuery,
  HistoryListResponse,
  LeaderboardQuery,
  LeaderboardResponse,
} from '@quizzer/shared';
import { z } from 'zod';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { requireUser } from '../auth/plugin';
import { HttpError } from '../http/httpError';
import type { StatsService } from '../stats/service';

export interface StatsRoutesOptions {
  stats: StatsService;
}

/** Leaderboard and history: for every member, from recorded games only. */
export const statsRoutes: FastifyPluginAsyncZod<StatsRoutesOptions> = async (app, { stats }) => {
  app.get(
    '/leaderboard',
    { schema: { querystring: LeaderboardQuery, response: { 200: LeaderboardResponse } } },
    async (request) => {
      requireUser(request);
      return stats.leaderboard(request.query);
    },
  );

  app.get(
    '/history',
    { schema: { querystring: HistoryListQuery, response: { 200: HistoryListResponse } } },
    async (request) => {
      requireUser(request);
      const page = await stats.history(request.query);
      if (!page) throw new HttpError(400, 'INVALID_PAYLOAD', 'Unknown cursor');
      return page;
    },
  );

  app.get(
    '/history/:id',
    {
      schema: {
        params: z.object({ id: z.string().max(100) }),
        response: { 200: HistoryGameResponse },
      },
    },
    async (request) => {
      requireUser(request);
      const game = await stats.game(request.params.id);
      if (!game) throw new HttpError(404, 'NOT_FOUND', 'Game not found');
      return { game };
    },
  );
};
