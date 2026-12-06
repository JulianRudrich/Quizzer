import { describe, expect, it } from 'vitest';
import { nextRandom, randomItem, shuffled } from './rng';

describe('mulberry32', () => {
  it('produces a reproducible sequence in [0, 1)', () => {
    const a = { rng: 12345 };
    const b = { rng: 12345 };
    const sequence = Array.from({ length: 1000 }, () => nextRandom(a));
    expect(Array.from({ length: 1000 }, () => nextRandom(b))).toEqual(sequence);
    for (const value of sequence) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
    expect(new Set(sequence).size).toBeGreaterThan(990);
    expect(a.rng).toBe(b.rng);
  });

  it('keeps its state a 32-bit unsigned integer', () => {
    const holder = { rng: 0xffffffff };
    nextRandom(holder);
    expect(Number.isInteger(holder.rng)).toBe(true);
    expect(holder.rng).toBeGreaterThanOrEqual(0);
    expect(holder.rng).toBeLessThan(2 ** 32);
  });

  it('picks items and shuffles without losing any', () => {
    const holder = { rng: 7 };
    expect(randomItem(holder, [])).toBeUndefined();
    expect(['a', 'b', 'c']).toContain(randomItem(holder, ['a', 'b', 'c']));
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const result = shuffled(holder, items);
    expect([...result].sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});
