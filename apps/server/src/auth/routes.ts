import { AuthProvidersResponse, DevLoginBody, MeResponse } from '@quizzer/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../db/client';
import { devLoginEnabled, type Env } from '../env';
import {
  type CookieSettings,
  clearOAuthStateCookie,
  clearSessionCookie,
  setOAuthStateCookie,
  setSessionCookie,
} from './cookies';
import { type DiscordClient, discordAvatarUrl, discordDisplayName } from './discord';
import { sanitizeReturnTo } from './returnTo';
import type { SessionStore } from './sessions';
import { newToken, safeEqual } from './tokens';
import { toUserDto, upsertUser } from './users';

export interface AuthRoutesOptions {
  env: Env;
  db: Db;
  sessions: SessionStore;
  cookies: CookieSettings;
  discord: DiscordClient | null;
  now: () => Date;
  /** Ends the live (Socket.IO) connections of a session that logs out. */
  endSession?: (tokenHash: Buffer) => void;
}

/** The OAuth state cookie carries the CSRF state and where to go after login. */
function encodeState(state: string, returnTo: string): string {
  return `${state}.${Buffer.from(returnTo).toString('base64url')}`;
}

function decodeState(value: string | undefined): { state: string; returnTo: string } | null {
  if (!value) return null;
  const [state, encoded] = value.split('.', 2);
  if (!state || encoded === undefined) return null;
  return {
    state,
    returnTo: sanitizeReturnTo(Buffer.from(encoded, 'base64url').toString('utf8')),
  };
}

export const authRoutes: FastifyPluginAsyncZod<AuthRoutesOptions> = async (app, options) => {
  const { env, db, sessions, cookies, discord, now, endSession } = options;

  app.get(
    '/auth/providers',
    { schema: { response: { 200: AuthProvidersResponse } } },
    async () => ({ discord: discord !== null, devLogin: devLoginEnabled(env) }),
  );

  if (discord) {
    app.get(
      '/auth/discord/login',
      { schema: { querystring: z.object({ returnTo: z.string().optional() }) } },
      async (request, reply) => {
        const state = newToken();
        setOAuthStateCookie(
          reply,
          cookies,
          encodeState(state, sanitizeReturnTo(request.query.returnTo)),
        );
        return reply.redirect(discord.authorizeUrl(state));
      },
    );

    app.get(
      '/auth/discord/callback',
      {
        schema: {
          querystring: z.object({
            code: z.string().max(512).optional(),
            state: z.string().max(512).optional(),
            error: z.string().max(200).optional(),
          }),
        },
      },
      async (request, reply) => {
        const stored = decodeState(request.cookies[cookies.oauthState]);
        clearOAuthStateCookie(reply, cookies);
        const { code, state, error } = request.query;

        if (error) {
          return reply.redirect(error === 'access_denied' ? '/?login=denied' : '/?login=failed');
        }
        if (!stored || !code || !state || !safeEqual(state, stored.state)) {
          request.log.warn('discord login: missing or mismatching state');
          return reply.redirect('/?login=failed');
        }

        try {
          const accessToken = await discord.exchangeCode(code);
          const [profile, member] = await Promise.all([
            discord.getUser(accessToken),
            discord.getGuildMember(accessToken),
          ]);
          if (!member) {
            request.log.info({ discordId: profile.id }, 'login refused: not a member of the guild');
            return reply.redirect('/no-access');
          }

          const user = await upsertUser(
            db,
            {
              discordId: profile.id,
              username: profile.username,
              displayName: discordDisplayName(profile, member),
              avatarUrl: discordAvatarUrl(profile, member, discord.guildId),
              isAdmin: env.ADMIN_DISCORD_IDS.includes(profile.id),
            },
            now(),
          );
          const session = await sessions.create(user.id, request.headers['user-agent'], now());
          setSessionCookie(reply, cookies, session.token, session.expiresAt);
          request.log.info({ userId: user.id }, 'user logged in');
          return reply.redirect(stored.returnTo);
        } catch (err) {
          request.log.warn({ err }, 'discord login failed');
          return reply.redirect('/?login=failed');
        }
      },
    );
  }

  app.post('/auth/logout', async (request, reply) => {
    if (request.session) {
      await sessions.revoke(request.session.tokenHash);
      endSession?.(request.session.tokenHash);
    }
    clearSessionCookie(reply, cookies);
    return reply.code(204).send();
  });

  if (devLoginEnabled(env)) {
    app.post(
      '/auth/dev-login',
      { schema: { body: DevLoginBody, response: { 200: MeResponse } } },
      async (request, reply) => {
        const { name } = request.body;
        const user = await upsertUser(
          db,
          {
            discordId: `dev:${name.toLowerCase()}`,
            username: name,
            displayName: name,
            avatarUrl: null,
            isAdmin: false,
          },
          now(),
        );
        const session = await sessions.create(user.id, request.headers['user-agent'], now());
        setSessionCookie(reply, cookies, session.token, session.expiresAt);
        return { user: toUserDto(user) };
      },
    );
  }
};
