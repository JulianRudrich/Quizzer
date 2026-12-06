import { AuthProvidersResponse, MeResponse, type UserDto } from '@quizzer/shared';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { closeSocket } from '../realtime/socket';
import { ApiError, apiGet, apiPost, apiPostEmpty, isUnauthenticated } from './client';

const USER_INDEPENDENT_QUERIES = new Set(['health', 'me', 'auth']);

/** The logged-in user, or null when nobody is logged in. */
export const meQuery = queryOptions({
  queryKey: ['me'],
  queryFn: async ({ signal }): Promise<UserDto | null> => {
    try {
      return (await apiGet('/api/me', MeResponse, { signal })).user;
    } catch (error) {
      if (isUnauthenticated(error)) return null;
      throw error;
    }
  },
  staleTime: 5 * 60_000,
  retry: (failureCount, error) =>
    failureCount < 2 && !(error instanceof ApiError && error.status < 500),
});

export const providersQuery = queryOptions({
  queryKey: ['auth', 'providers'],
  queryFn: ({ signal }) => apiGet('/api/auth/providers', AuthProvidersResponse, { signal }),
  staleTime: Infinity,
});

/** Starts the Discord OAuth flow; the server sends the user back to `returnTo` afterwards. */
export function discordLoginUrl(returnTo: string): string {
  return `/api/auth/discord/login?returnTo=${encodeURIComponent(returnTo)}`;
}

export function useDevLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => apiPost('/api/auth/dev-login', { name }, MeResponse),
    onSuccess: ({ user }) => queryClient.setQueryData(meQuery.queryKey, user),
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiPostEmpty('/api/auth/logout'),
    onSuccess: () => {
      closeSocket();
      queryClient.setQueryData(meQuery.queryKey, null);
      // Drop everything that belonged to the previous user. `me` must stay in the cache:
      // removing an observed query would leave its observers on a detached instance.
      queryClient.removeQueries({
        predicate: (query) => !USER_INDEPENDENT_QUERIES.has(String(query.queryKey[0])),
      });
    },
  });
}
