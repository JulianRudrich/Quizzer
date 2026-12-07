import { CreateGameResponse, GameListResponse, type GameSummary } from '@quizzer/shared';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost } from './client';

/** Open games (lobby or running), newest first; refreshed while the dashboard is open. */
export const openGamesQuery = queryOptions({
  queryKey: ['games'],
  queryFn: async ({ signal }) => (await apiGet('/api/games', GameListResponse, { signal })).games,
  refetchInterval: 15_000,
});

/** Opens a lobby for a quiz, or returns the game that is already open for it. */
export function useOpenLobby() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (quizId: string): Promise<GameSummary> =>
      (await apiPost('/api/games', { quizId }, CreateGameResponse)).game,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: openGamesQuery.queryKey }),
  });
}
