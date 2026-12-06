import { describe, expect, it } from 'vitest';
import { ApiErrorBody, HealthResponse } from './dto';

describe('dto schemas', () => {
  it('accepts a valid health response', () => {
    expect(HealthResponse.parse({ ok: true, appName: 'Dinopardy!' })).toEqual({
      ok: true,
      appName: 'Dinopardy!',
    });
  });

  it('rejects a health response without ok=true', () => {
    expect(HealthResponse.safeParse({ ok: false, appName: 'x' }).success).toBe(false);
  });

  it('parses API errors with optional message', () => {
    expect(ApiErrorBody.parse({ ok: false, code: 'NOT_FOUND' })).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
  });
});
