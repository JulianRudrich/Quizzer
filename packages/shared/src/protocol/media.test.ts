import { describe, expect, it } from 'vitest';
import { parseRevealVariant, RevealPreviewQuery, revealVariant } from './media';

describe('image stage variants', () => {
  it('names a stage by mode, number of steps and stage', () => {
    expect(revealVariant({ mode: 'blur', steps: 4, stage: 0 })).toBe('blur-4-0');
    expect(revealVariant({ mode: 'pixelate', steps: 6, stage: 5 })).toBe('pixelate-6-5');
  });

  it('reads back the stages it names, and nothing else', () => {
    for (const mode of ['blur', 'pixelate'] as const) {
      for (let steps = 2; steps <= 6; steps++) {
        for (let stage = 0; stage < steps; stage++) {
          expect(parseRevealVariant(revealVariant({ mode, steps, stage }))).toEqual({
            mode,
            steps,
            stage,
          });
        }
      }
    }
    for (const name of [
      'main',
      'thumb',
      'none-4-0',
      'blur-4-4',
      'blur-1-0',
      'blur-7-0',
      'blur-4--1',
      'blur-04-0',
      'blur-4-0.webp',
      'Blur-4-0',
      ' blur-4-0',
    ]) {
      expect(parseRevealVariant(name), name).toBeNull();
    }
  });

  it('checks the preview query', () => {
    expect(RevealPreviewQuery.parse({ mode: 'blur', steps: '3' })).toEqual({
      mode: 'blur',
      steps: 3,
    });
    expect(RevealPreviewQuery.safeParse({ mode: 'none', steps: '3' }).success).toBe(false);
    expect(RevealPreviewQuery.safeParse({ mode: 'blur', steps: '1' }).success).toBe(false);
    expect(RevealPreviewQuery.safeParse({ mode: 'blur', steps: '2.5' }).success).toBe(false);
  });
});
