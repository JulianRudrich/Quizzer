import {
  HistoryGameResponse,
  HistoryListResponse,
  LeaderboardResponse,
  type StatsMode,
  type StatsPeriod,
} from '@quizzer/shared';
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query';
import { apiGet } from './client';

export function leaderboardQuery(period: StatsPeriod = 'all', mode: StatsMode = 'all') {
  return queryOptions({
    queryKey: ['leaderboard', period, mode],
    queryFn: ({ signal }) =>
      apiGet(`/api/leaderboard?period=${period}&mode=${mode}`, LeaderboardResponse, { signal }),
  });
}

/** The recorded evenings, page by page (newest first). */
export const historyQuery = infiniteQueryOptions({
  queryKey: ['history', 'list'],
  queryFn: ({ pageParam, signal }) =>
    apiGet(
      pageParam === null ? '/api/history' : `/api/history?before=${encodeURIComponent(pageParam)}`,
      HistoryListResponse,
      { signal },
    ),
  initialPageParam: null as string | null,
  getNextPageParam: (page) => page.next,
});

/** The last few evenings, for the dashboard. */
export const recentEveningsQuery = queryOptions({
  queryKey: ['history', 'recent'],
  queryFn: async ({ signal }) =>
    (await apiGet('/api/history?limit=3', HistoryListResponse, { signal })).games,
});

export function historyGameQuery(gameId: string) {
  return queryOptions({
    queryKey: ['history', 'game', gameId],
    queryFn: async ({ signal }) =>
      (await apiGet(`/api/history/${encodeURIComponent(gameId)}`, HistoryGameResponse, { signal }))
        .game,
    // A missing game stays missing.
    retry: false,
  });
}
