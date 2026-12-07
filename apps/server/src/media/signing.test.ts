import { describe, expect, it } from 'vitest';
import { MediaSigner, SignedUrlCache } from './signing';

const HOUR = 60 * 60 * 1000;
const ID = '0b6f3c64-4c1e-4a39-9a63-5b0f6d3c2a11';
const START = Date.parse('2026-01-01T10:20:00.000Z');

function query(url: string) {
  const params = new URL(url, 'http://x').searchParams;
  return { e: params.get('e') ?? '', s: params.get('s') ?? '' };
}

describe('MediaSigner', () => {
  const signer = new MediaSigner('a-secret-that-is-long-enough-for-tests');

  it('signs one variant of one file until the expiry', () => {
    const url = signer.url(ID, 'main', START + HOUR);
    const { e, s } = query(url);
    expect(signer.verify(ID, 'main', e, s, START)).toBe(START + HOUR);
    expect(signer.verify(ID, 'thumb', e, s, START)).toBeNull();
    expect(signer.verify(ID.replace('0b', '1b'), 'main', e, s, START)).toBeNull();
    expect(signer.verify(ID, 'main', String(Number(e) + 1), s, START)).toBeNull();
    expect(signer.verify(ID, 'main', e, `${s}x`, START)).toBeNull();
    expect(signer.verify(ID, 'main', e, s, START + HOUR)).toBeNull();
    expect(signer.verify(ID, 'main', 'soon', s, START)).toBeNull();
    expect(
      new MediaSigner('another-secret-that-is-long-enough').verify(ID, 'main', e, s, START),
    ).toBeNull();
  });

  it('rounds expiries up to the full hour, so links stay the same for a while', () => {
    const a = signer.urlFor(ID, 'main', START);
    const b = signer.urlFor(ID, 'main', START + 30 * 60 * 1000);
    expect(a).toBe(b);
    expect(Number(query(a).e) * 1000).toBe(Date.parse('2026-01-01T17:00:00.000Z'));
  });
});

describe('SignedUrlCache', () => {
  it('keeps a link until less than an hour of it is left', () => {
    let now = START;
    const cache = new SignedUrlCache(
      new MediaSigner('a-secret-that-is-long-enough-for-tests'),
      () => now,
    );
    const first = cache.get(ID, 'main');
    now += 5 * HOUR;
    expect(cache.get(ID, 'main')).toBe(first);
    now += 40 * 60 * 1000;
    const second = cache.get(ID, 'main');
    expect(second).not.toBe(first);
    expect(Number(query(second).e) * 1000 - now).toBeGreaterThanOrEqual(6 * HOUR);
  });
});
