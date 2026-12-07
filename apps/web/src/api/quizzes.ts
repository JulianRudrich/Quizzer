import {
  CollaboratorsResponse,
  CreateQuizResponse,
  type QuizDoc,
  QuizListResponse,
  type QuizSummary,
  UserListResponse,
} from '@quizzer/shared';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiGet, apiPost, apiSend } from './client';

export const quizzesQuery = queryOptions({
  queryKey: ['quizzes'],
  queryFn: async ({ signal }) =>
    (await apiGet('/api/quizzes', QuizListResponse, { signal })).quizzes,
});

export const usersQuery = queryOptions({
  queryKey: ['users'],
  queryFn: async ({ signal }) => (await apiGet('/api/users', UserListResponse, { signal })).users,
  staleTime: 60_000,
});

/** A new quiz in the classic format, or with the given document (an import). */
export async function createQuiz(title: string, doc?: QuizDoc): Promise<QuizSummary> {
  return (await apiPost('/api/quizzes', { title, doc }, CreateQuizResponse)).quiz;
}

export function useCreateQuiz() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title: string) => createQuiz(title),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: quizzesQuery.queryKey }),
  });
}

export function useDeleteQuiz() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (quizId: string) => apiDelete(`/api/quizzes/${quizId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: quizzesQuery.queryKey }),
  });
}

/** Adds (`add: true`) or removes a co-author; a co-author can also remove themselves. */
export function useSetCollaborator(quizId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, add }: { userId: string; add: boolean }) =>
      (
        await apiSend(
          add ? 'PUT' : 'DELETE',
          `/api/quizzes/${quizId}/collaborators/${userId}`,
          CollaboratorsResponse,
        )
      ).collaborators,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: quizzesQuery.queryKey }),
  });
}
