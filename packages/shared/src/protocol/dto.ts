import { z } from 'zod';

/** GET /api/health */
export const HealthResponse = z.object({
  ok: z.literal(true),
  appName: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** Error body of every failed REST call. */
export const ApiErrorBody = z.object({
  ok: z.literal(false),
  code: z.string(),
  message: z.string().optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;
