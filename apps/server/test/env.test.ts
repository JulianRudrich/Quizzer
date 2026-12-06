import { describe, expect, it } from 'vitest';
import { discordSettings, parseEnv } from '../src/env';
import { DISCORD_ENV } from './helpers';

describe('parseEnv', () => {
  it('applies defaults', () => {
    const env = parseEnv({});
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      APP_NAME: 'Dinopardy!',
      TRUST_PROXY: false,
      DEV_LOGIN: false,
      ADMIN_DISCORD_IDS: [],
      SESSION_TTL_DAYS: 30,
    });
  });

  it('coerces numbers, booleans and ID lists', () => {
    const env = parseEnv({
      PORT: '8080',
      TRUST_PROXY: 'true',
      ADMIN_DISCORD_IDS: ' 111111111111111111 ,222222222222222222,',
    });
    expect(env.PORT).toBe(8080);
    expect(env.TRUST_PROXY).toBe(true);
    expect(env.ADMIN_DISCORD_IDS).toEqual(['111111111111111111', '222222222222222222']);
  });

  it('reports every invalid variable in one readable error', () => {
    expect(() => parseEnv({ PORT: 'abc', PUBLIC_URL: 'not a url' })).toThrowError(
      /PORT[\s\S]*PUBLIC_URL|PUBLIC_URL[\s\S]*PORT/,
    );
  });

  it('treats empty values like unset ones', () => {
    const env = parseEnv({ DISCORD_CLIENT_ID: '', DISCORD_GUILD_ID: '', ADMIN_DISCORD_IDS: '' });
    expect(env.DISCORD_CLIENT_ID).toBeUndefined();
    expect(env.ADMIN_DISCORD_IDS).toEqual([]);
  });

  it('requires the Discord settings together', () => {
    expect(() => parseEnv({ DISCORD_CLIENT_ID: 'x' })).toThrowError(/together/);
  });

  it('requires Discord login in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrowError(
      /Discord login must be configured in production/,
    );
    expect(() => parseEnv({ NODE_ENV: 'production', ...DISCORD_ENV })).not.toThrow();
  });

  it('derives the OAuth callback from PUBLIC_URL', () => {
    const env = parseEnv({ ...DISCORD_ENV, PUBLIC_URL: 'https://quiz.example.com' });
    expect(discordSettings(env)?.redirectUri).toBe(
      'https://quiz.example.com/api/auth/discord/callback',
    );
    expect(discordSettings(parseEnv({}))).toBeNull();
  });
});
