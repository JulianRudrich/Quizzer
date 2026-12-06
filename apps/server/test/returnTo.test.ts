import { describe, expect, it } from 'vitest';
import { sanitizeReturnTo } from '../src/auth/returnTo';

describe('sanitizeReturnTo', () => {
  it.each([
    ['/play/AB12', '/play/AB12'],
    ['/history/42?tab=fragen#q3', '/history/42?tab=fragen#q3'],
    ['/', '/'],
  ])('keeps the relative path %s', (input, expected) => {
    expect(sanitizeReturnTo(input)).toBe(expected);
  });

  it('keeps percent-encoded characters encoded (no header injection)', () => {
    expect(sanitizeReturnTo('/%0d%0aSet-Cookie:x')).toBe('/%0d%0aSet-Cookie:x');
  });

  it.each([
    undefined,
    null,
    '',
    'play/AB12',
    'https://evil.example/',
    '//evil.example/path',
    '/\\evil.example',
    '/\nfoo',
    'javascript:alert(1)',
    `/${'a'.repeat(600)}`,
  ])('falls back to / for %j', (input) => {
    expect(sanitizeReturnTo(input)).toBe('/');
  });
});
