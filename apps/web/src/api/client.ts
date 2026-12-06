import { ApiErrorBody } from '@quizzer/shared';
import type { z } from 'zod';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ApiError';
  }
}

/** Fetches a same-origin JSON endpoint and validates the response with a shared zod schema. */
export async function apiGet<S extends z.ZodType>(
  path: string,
  schema: S,
  init?: RequestInit,
): Promise<z.output<S>> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: { Accept: 'application/json', ...init?.headers },
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = ApiErrorBody.safeParse(body);
    throw error.success
      ? new ApiError(res.status, error.data.code, error.data.message)
      : new ApiError(res.status, `HTTP_${res.status}`);
  }
  return schema.parse(body);
}
