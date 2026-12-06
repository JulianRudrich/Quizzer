import { z } from 'zod';
import type { DiscordSettings } from '../env';

const API_BASE = 'https://discord.com/api/v10';
const AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
const CDN = 'https://cdn.discordapp.com';
const SCOPES = ['identify', 'guilds.members.read'];
const TIMEOUT_MS = 10_000;

const TokenResponse = z.object({
  access_token: z.string().min(1),
  token_type: z.string(),
});

export const DiscordUser = z.object({
  id: z.string().regex(/^\d+$/),
  username: z.string(),
  global_name: z.string().nullish(),
  avatar: z.string().nullish(),
});
export type DiscordUser = z.infer<typeof DiscordUser>;

export const DiscordMember = z.object({
  nick: z.string().nullish(),
  avatar: z.string().nullish(),
});
export type DiscordMember = z.infer<typeof DiscordMember>;

export class DiscordApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'DiscordApiError';
  }
}

/** Minimal Discord OAuth2 client. Tokens are used once during login and never stored. */
export class DiscordClient {
  constructor(
    private readonly settings: DiscordSettings,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get guildId(): string {
    return this.settings.guildId;
  }

  authorizeUrl(state: string): string {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.settings.clientId,
      scope: SCOPES.join(' '),
      redirect_uri: this.settings.redirectUri,
      state,
      // Skips the consent screen for users who already authorized the app.
      prompt: 'none',
    });
    return `${AUTHORIZE_URL}?${params.toString()}`;
  }

  async exchangeCode(code: string): Promise<string> {
    const credentials = Buffer.from(
      `${this.settings.clientId}:${this.settings.clientSecret}`,
    ).toString('base64');
    const res = await this.request('/oauth2/token', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: this.settings.redirectUri,
      }),
    });
    return TokenResponse.parse(await res.json()).access_token;
  }

  async getUser(accessToken: string): Promise<DiscordUser> {
    const res = await this.request('/users/@me', { headers: bearer(accessToken) });
    return DiscordUser.parse(await res.json());
  }

  /** The user's membership in the configured guild, or null if they are not a member. */
  async getGuildMember(accessToken: string): Promise<DiscordMember | null> {
    const res = await this.request(
      `/users/@me/guilds/${this.settings.guildId}/member`,
      { headers: bearer(accessToken) },
      [403, 404],
    );
    if (res.status === 403 || res.status === 404) return null;
    return DiscordMember.parse(await res.json());
  }

  private async request(path: string, init: RequestInit, allowedStatus: number[] = []) {
    const res = await this.fetchImpl(`${API_BASE}${path}`, {
      ...init,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok && !allowedStatus.includes(res.status)) {
      throw new DiscordApiError(res.status, `Discord API ${path} answered ${res.status}`);
    }
    return res;
  }
}

function bearer(accessToken: string) {
  return { Authorization: `Bearer ${accessToken}` };
}

/** Server avatar, else profile avatar, else Discord's default avatar for the account. */
export function discordAvatarUrl(user: DiscordUser, member: DiscordMember, guildId: string) {
  if (member.avatar) {
    return `${CDN}/guilds/${guildId}/users/${user.id}/avatars/${member.avatar}.png?size=128`;
  }
  if (user.avatar) return `${CDN}/avatars/${user.id}/${user.avatar}.png?size=128`;
  const index = Number((BigInt(user.id) >> 22n) % 6n);
  return `${CDN}/embed/avatars/${index}.png`;
}

/** Server nickname, else global display name, else username. */
export function discordDisplayName(user: DiscordUser, member: DiscordMember): string {
  const name = member.nick?.trim() || user.global_name?.trim() || user.username;
  return name.slice(0, 64);
}
