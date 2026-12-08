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

/** Same-origin JSON request; returns the parsed body (undefined for 204) or throws ApiError. */
async function request(path: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');

  const res = await fetch(path, { credentials: 'same-origin', ...init, headers });
  if (res.status === 204) return undefined;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const error = ApiErrorBody.safeParse(body);
    throw error.success
      ? new ApiError(res.status, error.data.code, error.data.message)
      : new ApiError(res.status, `HTTP_${res.status}`);
  }
  return body;
}

export async function apiGet<S extends z.ZodType>(
  path: string,
  schema: S,
  init?: { signal?: AbortSignal },
): Promise<z.output<S>> {
  return schema.parse(await request(path, { signal: init?.signal }));
}

export async function apiPost<S extends z.ZodType>(
  path: string,
  body: unknown,
  schema: S,
  init?: { signal?: AbortSignal },
): Promise<z.output<S>> {
  return schema.parse(
    await request(path, { method: 'POST', body: JSON.stringify(body), signal: init?.signal }),
  );
}

/** PUT or DELETE with a JSON response. */
export async function apiSend<S extends z.ZodType>(
  method: 'PUT' | 'DELETE',
  path: string,
  schema: S,
): Promise<z.output<S>> {
  return schema.parse(await request(path, { method }));
}

/** DELETE without a response body (204). */
export async function apiDelete(path: string): Promise<void> {
  await request(path, { method: 'DELETE' });
}

/** POST without a response body (204). */
export async function apiPostEmpty(path: string, body?: unknown): Promise<void> {
  await request(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export function isUnauthenticated(error: unknown): boolean {
  return error instanceof ApiError && error.status === 401;
}
