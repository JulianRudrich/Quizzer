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

/** The logged-in user as the client sees it. */
export const UserDto = z.object({
  id: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
  isAdmin: z.boolean(),
});
export type UserDto = z.infer<typeof UserDto>;

/** GET /api/me */
export const MeResponse = z.object({ user: UserDto });
export type MeResponse = z.infer<typeof MeResponse>;

/** GET /api/auth/providers: which login buttons the client should offer. */
export const AuthProvidersResponse = z.object({
  discord: z.boolean(),
  devLogin: z.boolean(),
});
export type AuthProvidersResponse = z.infer<typeof AuthProvidersResponse>;

/** POST /api/auth/dev-login (development and tests only). */
export const DevLoginBody = z.object({
  name: z.string().trim().min(1).max(32),
});
export type DevLoginBody = z.infer<typeof DevLoginBody>;

/** Values of the `?login=` query parameter after a failed Discord login. */
export const LoginError = z.enum(['denied', 'failed']);
export type LoginError = z.infer<typeof LoginError>;
