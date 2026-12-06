import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/env';

describe('parseEnv', () => {
  it('applies defaults', () => {
    const env = parseEnv({});
    expect(env).toMatchObject({
      NODE_ENV: 'development',
      PORT: 3000,
      APP_NAME: 'Dinopardy!',
      TRUST_PROXY: false,
    });
  });

  it('coerces numbers and booleans', () => {
    const env = parseEnv({ PORT: '8080', TRUST_PROXY: 'true' });
    expect(env.PORT).toBe(8080);
    expect(env.TRUST_PROXY).toBe(true);
  });

  it('reports every invalid variable in one readable error', () => {
    expect(() => parseEnv({ PORT: 'abc', PUBLIC_URL: 'not a url' })).toThrowError(
      /PORT[\s\S]*PUBLIC_URL|PUBLIC_URL[\s\S]*PORT/,
    );
  });
});
