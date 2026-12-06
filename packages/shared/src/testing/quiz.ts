import fc from 'fast-check';
import type { IdFactory } from '../ids';
import type { EditableQuiz, QuizOp } from '../quiz/ops';
import { defaultQuizSettings, QUIZ_SCHEMA_VERSION } from '../quiz/schema';
import { createDinopardyTemplate, createRound } from '../quiz/template';

/** Test-only helpers (not exported from the package). */

export function sequentialIds(prefix = 'id'): IdFactory {
  let next = 0;
  return () => `${prefix}${next++}`;
}

/** The classic two-round template with predictable IDs (id0, id1, …). */
export function editableQuiz(newId: IdFactory = sequentialIds()): EditableQuiz {
  return { title: 'Testquiz', description: '', doc: createDinopardyTemplate(newId) };
}

/** Two tiny rounds, so random edits often run into the lower limits. */
export function smallQuiz(newId: IdFactory = sequentialIds()): EditableQuiz {
  return {
    title: 'Mini',
    description: '',
    doc: {
      schemaVersion: QUIZ_SCHEMA_VERSION,
      settings: defaultQuizSettings(),
      rounds: [
        createRound({ name: 'Eins', rowPoints: [100, 200], categoryNames: ['A', 'B'] }, newId),
        createRound({ name: 'Zwei', rowPoints: [300], categoryNames: ['C'] }, newId),
      ],
    },
  };
}

/** A small or the classic quiz to start random edits from. */
export const startQuiz: fc.Arbitrary<() => EditableQuiz> = fc.constantFrom(
  () => smallQuiz(),
  () => editableQuiz(),
);

export const OP_KINDS = [
  'setMeta',
  'setSettings',
  'setQuestion',
  'moveQuestion',
  'renameCategory',
  'addCategory',
  'moveCategory',
  'removeCategory',
  'addRow',
  'removeRow',
  'setRowPoints',
  'addRound',
  'renameRound',
  'moveRound',
  'removeRound',
] as const satisfies readonly QuizOp['type'][];

/**
 * A random edit that picks its targets only when it is applied, from the quiz as it is then;
 * so random sequences keep hitting existing things, and concurrent editors still collide.
 */
export interface OpIntent {
  kind: (typeof OP_KINDS)[number];
  picks: [number, number, number];
  text: string;
}

/** Typing is by far the most common edit. */
const KIND_WEIGHTS: Partial<Record<OpIntent['kind'], number>> = {
  setQuestion: 8,
  renameCategory: 2,
};

export const opIntent: fc.Arbitrary<OpIntent> = fc.record({
  kind: fc.oneof(
    ...OP_KINDS.map((kind) => ({ arbitrary: fc.constant(kind), weight: KIND_WEIGHTS[kind] ?? 1 })),
  ),
  picks: fc.tuple(fc.nat(), fc.nat(), fc.nat()),
  text: fc.string({ maxLength: 8 }),
});

function pick<T>(items: readonly T[], n: number): T {
  const item = items[n % items.length];
  if (item === undefined) throw new Error('nothing to pick from');
  return item;
}

/** Turns an intent into a concrete op for the current quiz; new IDs come from `newId`. */
export function resolveIntent(quiz: EditableQuiz, intent: OpIntent, newId: IdFactory): QuizOp {
  const [a, b, c] = intent.picks;
  const { rounds } = quiz.doc;
  const categories = rounds.flatMap((r) => r.categories);
  const questions = categories.flatMap((cat) => cat.questions);
  const round = pick(rounds, a);

  switch (intent.kind) {
    case 'setMeta':
      return b % 2 === 0
        ? { type: 'setMeta', title: `T${intent.text}` }
        : { type: 'setMeta', description: intent.text };
    case 'setSettings':
      return {
        type: 'setSettings',
        patch: b % 2 === 0 ? { maxPlayers: 2 + (c % 9) } : { scoring: { wrong: -(c % 5) / 4 } },
      };
    case 'setQuestion': {
      const questionId = pick(questions, a).id;
      if (b % 3 === 0) return { type: 'setQuestion', questionId, hostNotes: intent.text };
      const side =
        c % 5 === 0
          ? {
              text: intent.text,
              image: { mediaId: `m${c % 3}`, reveal: 'none' as const, steps: 4 },
            }
          : c % 7 === 0
            ? { text: intent.text, image: null }
            : { text: intent.text };
      return b % 3 === 1
        ? { type: 'setQuestion', questionId, prompt: side }
        : { type: 'setQuestion', questionId, answer: side };
    }
    case 'moveQuestion':
      return { type: 'moveQuestion', questionId: pick(questions, a).id, toRow: b % 8 };
    case 'renameCategory':
      return { type: 'renameCategory', categoryId: pick(categories, a).id, name: intent.text };
    case 'addCategory':
      return {
        type: 'addCategory',
        roundId: round.id,
        index: b % 9,
        category: {
          id: newId(),
          name: intent.text,
          questionIds: round.rowPoints.map(() => newId()),
        },
      };
    case 'moveCategory':
      return { type: 'moveCategory', categoryId: pick(categories, a).id, toIndex: b % 8 };
    case 'removeCategory':
      return { type: 'removeCategory', categoryId: pick(categories, a).id };
    case 'addRow':
      return {
        type: 'addRow',
        roundId: round.id,
        index: b % 9,
        points: (c % 10) * 100,
        questionIds: Object.fromEntries(round.categories.map((cat) => [cat.id, newId()])),
      };
    case 'removeRow':
      return { type: 'removeRow', questionId: pick(questions, a).id };
    case 'setRowPoints':
      return {
        type: 'setRowPoints',
        roundId: round.id,
        rowPoints: round.rowPoints.map((points, row) =>
          row === b % round.rowPoints.length ? (c % 10) * 100 : points,
        ),
      };
    case 'addRound':
      return {
        type: 'addRound',
        index: b % 6,
        round: createRound(
          {
            name: intent.text,
            rowPoints: [100, 200].slice(0, 1 + (c % 2)),
            categoryNames: ['A', 'B'].slice(0, 1 + (b % 2)),
          },
          newId,
        ),
      };
    case 'renameRound':
      return { type: 'renameRound', roundId: round.id, name: intent.text };
    case 'moveRound':
      return { type: 'moveRound', roundId: round.id, toIndex: b % 5 };
    case 'removeRound':
      return { type: 'removeRound', roundId: round.id };
  }
}
