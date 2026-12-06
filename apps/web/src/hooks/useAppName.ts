import { DEFAULT_APP_NAME } from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import { healthQuery } from '../api/health';

/** Display name of the app ("Dinopardy!" unless the server is configured otherwise). */
export function useAppName(): string {
  const { data } = useQuery(healthQuery);
  return data?.appName ?? DEFAULT_APP_NAME;
}
