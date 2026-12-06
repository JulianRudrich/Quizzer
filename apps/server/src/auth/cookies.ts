import type { FastifyReply } from 'fastify';
import { type Env, usesSecureCookies } from '../env';

export interface CookieSettings {
  secure: boolean;
  session: string;
  oauthState: string;
}

/**
 * Over HTTPS the cookies use the `__Host-` prefix (Secure, Path=/, no Domain), which browsers
 * enforce. Plain-HTTP development gets unprefixed names because Secure cookies need HTTPS.
 */
export function cookieSettings(env: Env): CookieSettings {
  const secure = usesSecureCookies(env);
  return {
    secure,
    session: secure ? '__Host-sid' : 'quizzer_sid',
    oauthState: secure ? '__Host-oauth' : 'quizzer_oauth',
  };
}

function baseOptions(settings: CookieSettings) {
  return { path: '/', httpOnly: true, secure: settings.secure, sameSite: 'lax' as const };
}

export function setSessionCookie(
  reply: FastifyReply,
  settings: CookieSettings,
  token: string,
  expiresAt: Date,
) {
  reply.setCookie(settings.session, token, { ...baseOptions(settings), expires: expiresAt });
}

export function clearSessionCookie(reply: FastifyReply, settings: CookieSettings) {
  reply.clearCookie(settings.session, baseOptions(settings));
}

export function setOAuthStateCookie(reply: FastifyReply, settings: CookieSettings, value: string) {
  reply.setCookie(settings.oauthState, value, { ...baseOptions(settings), maxAge: 10 * 60 });
}

export function clearOAuthStateCookie(reply: FastifyReply, settings: CookieSettings) {
  reply.clearCookie(settings.oauthState, baseOptions(settings));
}
