import { describe, expect, it } from 'vitest';
import { createId } from '../ids';
import { createDinopardyTemplate, DINOPARDY_CATEGORIES } from './template';

describe('createDinopardyTemplate', () => {
  it('builds two rounds of 6 × 4 with doubled points in round 2', () => {
    const doc = createDinopardyTemplate();
    expect(doc.rounds).toHaveLength(2);
    expect(doc.rounds.map((round) => round.rowPoints)).toEqual([
      [200, 300, 400, 500],
      [400, 600, 800, 1000],
    ]);
    expect(doc.rounds.map((round) => round.name)).toEqual(['Runde 1', 'Runde 2']);
    doc.rounds.forEach((round, index) => {
      expect(round.categories.map((category) => category.name)).toEqual(
        DINOPARDY_CATEGORIES[index],
      );
      for (const category of round.categories) expect(category.questions).toHaveLength(4);
    });
  });

  it('gives every round, category and question its own id', () => {
    const doc = createDinopardyTemplate();
    const ids = doc.rounds.flatMap((round) => [
      round.id,
      ...round.categories.flatMap((category) => [
        category.id,
        ...category.questions.map((q) => q.id),
      ]),
    ]);
    expect(ids).toHaveLength(2 + 12 + 48);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('createId', () => {
  it('creates url-safe ids of the requested length', () => {
    expect(createId()).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(createId(20)).toHaveLength(20);
  });
});
