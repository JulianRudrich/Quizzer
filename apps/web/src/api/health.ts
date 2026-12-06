import { HealthResponse } from '@quizzer/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiGet } from './client';

export const healthQuery = queryOptions({
  queryKey: ['health'],
  queryFn: ({ signal }) => apiGet('/api/health', HealthResponse, { signal }),
  staleTime: 60_000,
  retry: 1,
});
