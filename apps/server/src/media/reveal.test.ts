import { describe, expect, it } from 'vitest';
import { blurSigma, pixelColumns } from './reveal';

describe('image stages', () => {
  it('pixelates from 6 blocks across to 48 at the last obscured stage', () => {
    for (let steps = 2; steps <= 6; steps++) {
      const columns = Array.from({ length: steps }, (_, stage) =>
        pixelColumns({ mode: 'pixelate', steps, stage }),
      );
      expect(columns[0]).toBe(6);
      expect(columns.at(-1)).toBe(48);
      for (let i = 1; i < steps; i++) expect(columns[i]!).toBeGreaterThan(columns[i - 1]!);
    }
    expect(
      [0, 1, 2, 3].map((stage) => pixelColumns({ mode: 'pixelate', steps: 4, stage })),
    ).toEqual([6, 12, 24, 48]);
  });

  it('blurs less with every stage, but still clearly at the last one', () => {
    for (let steps = 2; steps <= 6; steps++) {
      const sigmas = Array.from({ length: steps }, (_, stage) =>
        blurSigma({ mode: 'blur', steps, stage }),
      );
      expect(sigmas[0]).toBeCloseTo(28);
      expect(sigmas.at(-1)).toBeCloseTo(4.5);
      for (let i = 1; i < steps; i++) expect(sigmas[i]!).toBeLessThan(sigmas[i - 1]!);
    }
  });
});
