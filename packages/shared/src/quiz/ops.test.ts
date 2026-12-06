import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { editableQuiz, opIntent, resolveIntent, sequentialIds, startQuiz } from '../testing/quiz';
import {
  applyOp,
  applyOps,
  applyOpsLenient,
  type EditableQuiz,
  type OpResult,
  QuizOp,
} from './ops';
import { QUIZ_LIMITS, QuizDoc } from './schema';
import { createRound } from './template';

function ok(result: OpResult): EditableQuiz {
  if (!result.ok) throw new Error(`op failed with ${result.code}`);
  return result.quiz;
}

const apply = (quiz: EditableQuiz, op: QuizOp) => ok(applyOp(quiz, op));

function failure(quiz: EditableQuiz, op: QuizOp) {
  const result = applyOp(quiz, op);
  return result.ok ? 'applied' : result.code;
}

const round = (quiz: EditableQuiz, r = 0) => quiz.doc.rounds[r]!;
const category = (quiz: EditableQuiz, r: number, c: number) => round(quiz, r).categories[c]!;
const question = (quiz: EditableQuiz, r: number, c: number, row: number) =>
  category(quiz, r, c).questions[row]!;
const questionIds = (quiz: EditableQuiz, r: number, c: number) =>
  category(quiz, r, c).questions.map((q) => q.id);

describe('applyOp', () => {
  it('returns a new quiz and leaves the input untouched', () => {
    const quiz = editableQuiz();
    const before = structuredClone(quiz);
    const next = apply(quiz, { type: 'setMeta', title: 'Neu' });
    expect(next.title).toBe('Neu');
    expect(quiz).toEqual(before);
  });

  it('sets title and description', () => {
    const next = apply(editableQuiz(), { type: 'setMeta', description: 'Nur Musik' });
    expect(next).toMatchObject({ title: 'Testquiz', description: 'Nur Musik' });
  });

  it('patches single settings and keeps the others', () => {
    const next = apply(editableQuiz(), {
      type: 'setSettings',
      patch: { buzzer: { windowSec: 10 }, scoring: { wrong: 0 } },
    });
    expect(next.doc.settings.buzzer).toEqual({ enabled: true, windowSec: 10 });
    expect(next.doc.settings.scoring).toEqual({
      correct: 1,
      wrong: 0,
      buzzCorrect: 0.5,
      buzzWrong: -0.25,
    });
    expect(next.doc.settings.maxPlayers).toBe(6);
  });

  describe('setQuestion', () => {
    const quiz = editableQuiz();
    const id = question(quiz, 0, 0, 0).id;

    it('patches text of either side', () => {
      let next = apply(quiz, { type: 'setQuestion', questionId: id, prompt: { text: 'Frage?' } });
      next = apply(next, { type: 'setQuestion', questionId: id, answer: { text: 'Antwort' } });
      expect(question(next, 0, 0, 0)).toEqual({
        id,
        prompt: { text: 'Frage?' },
        answer: { text: 'Antwort' },
      });
    });

    it('sets and removes image and clip', () => {
      const image = { mediaId: 'img1', reveal: 'blur' as const, steps: 3 };
      const clip = { kind: 'audio' as const, mediaId: 'aud1', startMs: 1000 };
      let next = apply(quiz, { type: 'setQuestion', questionId: id, prompt: { image, clip } });
      expect(question(next, 0, 0, 0).prompt).toEqual({ text: '', image, clip });
      next = apply(next, { type: 'setQuestion', questionId: id, prompt: { image: null } });
      expect(question(next, 0, 0, 0).prompt).toEqual({ text: '', clip });
      next = apply(next, { type: 'setQuestion', questionId: id, prompt: { clip: null } });
      expect(question(next, 0, 0, 0).prompt).toEqual({ text: '' });
    });

    it('never shares objects with the op', () => {
      const op = {
        type: 'setQuestion' as const,
        questionId: id,
        prompt: { image: { mediaId: 'img1', reveal: 'none' as const, steps: 4 } },
      };
      const next = apply(quiz, op);
      op.prompt.image.steps = 6;
      expect(question(next, 0, 0, 0).prompt.image?.steps).toBe(4);
    });

    it('sets host notes; an empty string removes them', () => {
      let next = apply(quiz, { type: 'setQuestion', questionId: id, hostNotes: 'Tipp' });
      expect(question(next, 0, 0, 0).hostNotes).toBe('Tipp');
      next = apply(next, { type: 'setQuestion', questionId: id, hostNotes: '' });
      expect(question(next, 0, 0, 0)).not.toHaveProperty('hostNotes');
    });

    it('fails for questions that do not exist', () => {
      expect(failure(quiz, { type: 'setQuestion', questionId: 'gone', hostNotes: 'x' })).toBe(
        'NOT_FOUND',
      );
    });
  });

  describe('moveQuestion', () => {
    const quiz = editableQuiz();
    const [q0, q1, q2, q3] = questionIds(quiz, 0, 0);

    it('moves a question within its category; the others shift', () => {
      const next = apply(quiz, { type: 'moveQuestion', questionId: q0!, toRow: 2 });
      expect(questionIds(next, 0, 0)).toEqual([q1, q2, q0, q3]);
      expect(questionIds(next, 0, 1)).toEqual(questionIds(quiz, 0, 1));
    });

    it('clamps the target row and changes nothing when applied again', () => {
      const once = apply(quiz, { type: 'moveQuestion', questionId: q1!, toRow: 7 });
      expect(questionIds(once, 0, 0)).toEqual([q0, q2, q3, q1]);
      expect(apply(once, { type: 'moveQuestion', questionId: q1!, toRow: 7 })).toEqual(once);
    });
  });

  it('renames categories and rounds', () => {
    const quiz = editableQuiz();
    let next = apply(quiz, {
      type: 'renameCategory',
      categoryId: category(quiz, 1, 2).id,
      name: 'Filme',
    });
    next = apply(next, { type: 'renameRound', roundId: round(quiz, 1).id, name: 'Finale' });
    expect(category(next, 1, 2).name).toBe('Filme');
    expect(round(next, 1).name).toBe('Finale');
    expect(failure(quiz, { type: 'renameCategory', categoryId: 'gone', name: 'x' })).toBe(
      'NOT_FOUND',
    );
  });

  describe('addCategory', () => {
    const quiz = editableQuiz();
    const roundId = round(quiz).id;
    const add = (index: number, id: string, questionIds: string[]): QuizOp => ({
      type: 'addCategory',
      roundId,
      index,
      category: { id, name: 'Neu', questionIds },
    });

    it('inserts an empty category with one question per row', () => {
      const next = apply(quiz, add(1, 'c', ['a', 'b', 'c1', 'd']));
      expect(round(next).categories).toHaveLength(7);
      expect(category(next, 0, 1)).toEqual({
        id: 'c',
        name: 'Neu',
        questions: ['a', 'b', 'c1', 'd'].map((id) => ({
          id,
          prompt: { text: '' },
          answer: { text: '' },
        })),
      });
    });

    it('clamps the position to the end', () => {
      const next = apply(quiz, add(8, 'c', ['a', 'b', 'c1', 'd']));
      expect(round(next).categories.at(-1)?.id).toBe('c');
    });

    it('needs exactly one new question ID per row', () => {
      expect(failure(quiz, add(0, 'c', ['a', 'b', 'c1']))).toBe('INVALID');
    });

    it('refuses IDs that are taken or repeated', () => {
      const taken = question(quiz, 1, 0, 0).id;
      expect(failure(quiz, add(0, 'c', ['a', 'b', 'c1', taken]))).toBe('DUPLICATE_ID');
      expect(failure(quiz, add(0, 'c', ['a', 'b', 'b', 'd']))).toBe('DUPLICATE_ID');
      expect(failure(quiz, add(0, 'a', ['a', 'b', 'c1', 'd']))).toBe('DUPLICATE_ID');
      // Sent twice (e.g. after a reconnect): the second one is refused, nothing doubles.
      const once = apply(quiz, add(0, 'c', ['a', 'b', 'c1', 'd']));
      expect(failure(once, add(0, 'c', ['a', 'b', 'c1', 'd']))).toBe('DUPLICATE_ID');
    });

    it('stops at the category limit', () => {
      const newId = sequentialIds('n');
      let next = quiz;
      while (round(next).categories.length < QUIZ_LIMITS.categories) {
        next = apply(next, add(0, newId(), [newId(), newId(), newId(), newId()]));
      }
      expect(failure(next, add(0, 'x', ['a', 'b', 'c1', 'd']))).toBe('LIMIT');
    });

    it('fails for rounds that do not exist', () => {
      expect(failure(quiz, { ...add(0, 'c', ['a']), roundId: 'gone' } as QuizOp)).toBe('NOT_FOUND');
    });
  });

  it('moves categories within their round', () => {
    const quiz = editableQuiz();
    const ids = round(quiz).categories.map((c) => c.id);
    const next = apply(quiz, { type: 'moveCategory', categoryId: ids[0]!, toIndex: 7 });
    expect(round(next).categories.map((c) => c.id)).toEqual([...ids.slice(1), ids[0]]);
  });

  it('removes categories but keeps at least one', () => {
    let quiz = editableQuiz();
    const id = category(quiz, 0, 0).id;
    quiz = apply(quiz, { type: 'removeCategory', categoryId: id });
    expect(round(quiz).categories).toHaveLength(5);
    expect(failure(quiz, { type: 'removeCategory', categoryId: id })).toBe('NOT_FOUND');
    while (round(quiz).categories.length > 1) {
      quiz = apply(quiz, { type: 'removeCategory', categoryId: category(quiz, 0, 0).id });
    }
    expect(failure(quiz, { type: 'removeCategory', categoryId: category(quiz, 0, 0).id })).toBe(
      'LIMIT',
    );
  });

  describe('rows', () => {
    const quiz = editableQuiz();
    const roundId = round(quiz).id;
    const newQuestionIds = (prefix: string) =>
      Object.fromEntries(round(quiz).categories.map((c, i) => [c.id, `${prefix}${i}`]));

    it('adds a row with a new question in every category', () => {
      const next = apply(quiz, {
        type: 'addRow',
        roundId,
        index: 1,
        points: 250,
        questionIds: newQuestionIds('r'),
      });
      expect(round(next).rowPoints).toEqual([200, 250, 300, 400, 500]);
      round(next).categories.forEach((c, i) => {
        expect(c.questions).toHaveLength(5);
        expect(c.questions[1]?.id).toBe(`r${i}`);
      });
    });

    it('needs a new question ID for exactly the categories of the round', () => {
      const ids = newQuestionIds('r');
      const [first] = Object.keys(ids);
      const missing = { ...ids };
      delete missing[first!];
      const op = { type: 'addRow', roundId, index: 0, points: 100 } as const;
      expect(failure(quiz, { ...op, questionIds: missing })).toBe('INVALID');
      expect(failure(quiz, { ...op, questionIds: { ...ids, other: 'x' } })).toBe('INVALID');
      expect(
        failure(quiz, { ...op, questionIds: { ...ids, [first!]: question(quiz, 0, 0, 0).id } }),
      ).toBe('DUPLICATE_ID');
    });

    it('stops at the row limit', () => {
      let next = quiz;
      for (let row = 4; row < QUIZ_LIMITS.rows; row++) {
        next = apply(next, {
          type: 'addRow',
          roundId,
          index: row,
          points: row * 100,
          questionIds: newQuestionIds(`r${row}-`),
        });
      }
      expect(
        failure(next, {
          type: 'addRow',
          roundId,
          index: 0,
          points: 1,
          questionIds: newQuestionIds('x'),
        }),
      ).toBe('LIMIT');
    });

    it('removes the row of a question in all categories', () => {
      const id = question(quiz, 0, 3, 2).id;
      const next = apply(quiz, { type: 'removeRow', questionId: id });
      expect(round(next).rowPoints).toEqual([200, 300, 500]);
      for (const c of round(next).categories) expect(c.questions).toHaveLength(3);
      expect(questionIds(next, 0, 0)).toEqual(
        questionIds(quiz, 0, 0).filter((_, row) => row !== 2),
      );
      // Sent twice: the row is gone, so the second one removes nothing more.
      expect(failure(next, { type: 'removeRow', questionId: id })).toBe('NOT_FOUND');
    });

    it('keeps at least one row', () => {
      let next = quiz;
      while (round(next).rowPoints.length > 1) {
        next = apply(next, { type: 'removeRow', questionId: question(next, 0, 0, 0).id });
      }
      expect(failure(next, { type: 'removeRow', questionId: question(next, 0, 0, 0).id })).toBe(
        'LIMIT',
      );
    });

    it('sets the points of all rows at once', () => {
      const next = apply(quiz, { type: 'setRowPoints', roundId, rowPoints: [1, 2, 3, 4] });
      expect(round(next).rowPoints).toEqual([1, 2, 3, 4]);
      expect(failure(quiz, { type: 'setRowPoints', roundId, rowPoints: [1, 2, 3] })).toBe(
        'INVALID',
      );
    });
  });

  describe('rounds', () => {
    const quiz = editableQuiz();
    const newRound = (prefix: string) =>
      createRound(
        { name: 'Bonus', rowPoints: [50], categoryNames: ['A', 'B'] },
        sequentialIds(prefix),
      );

    it('adds a round at a position, as a copy', () => {
      const added = newRound('b');
      const next = apply(quiz, { type: 'addRound', index: 0, round: added });
      expect(next.doc.rounds.map((r) => r.name)).toEqual(['Bonus', 'Runde 1', 'Runde 2']);
      added.name = 'changed';
      expect(round(next, 0).name).toBe('Bonus');
    });

    it('refuses rounds with an ID that is taken', () => {
      const added = newRound('b');
      added.categories[1]!.questions[0]!.id = question(quiz, 0, 0, 0).id;
      expect(failure(quiz, { type: 'addRound', index: 0, round: added })).toBe('DUPLICATE_ID');
    });

    it('stops at the round limit and keeps at least one round', () => {
      let next = quiz;
      for (let i = 2; i < QUIZ_LIMITS.rounds; i++) {
        next = apply(next, { type: 'addRound', index: i, round: newRound(`r${i}-`) });
      }
      expect(failure(next, { type: 'addRound', index: 0, round: newRound('x') })).toBe('LIMIT');

      next = quiz;
      next = apply(next, { type: 'removeRound', roundId: round(next, 0).id });
      expect(next.doc.rounds.map((r) => r.name)).toEqual(['Runde 2']);
      expect(failure(next, { type: 'removeRound', roundId: round(next, 0).id })).toBe('LIMIT');
    });

    it('moves rounds', () => {
      const next = apply(quiz, { type: 'moveRound', roundId: round(quiz, 1).id, toIndex: 0 });
      expect(next.doc.rounds.map((r) => r.name)).toEqual(['Runde 2', 'Runde 1']);
    });
  });
});

describe('applyOps and applyOpsLenient', () => {
  const quiz = editableQuiz();
  const valid: QuizOp = { type: 'setMeta', title: 'Neu' };
  const stale: QuizOp = { type: 'setQuestion', questionId: 'gone', hostNotes: 'x' };

  it('applyOps applies all or nothing', () => {
    expect(ok(applyOps(quiz, [valid, valid])).title).toBe('Neu');
    expect(applyOps(quiz, [valid, stale])).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('applyOpsLenient skips what does not fit and reports what took effect', () => {
    const result = applyOpsLenient(quiz, [stale, valid, stale]);
    expect(result.quiz.title).toBe('Neu');
    expect(result.applied).toEqual([valid]);
  });
});

describe('QuizOp schema', () => {
  it('keeps trailing spaces in titles (typing) but refuses blank titles', () => {
    expect(QuizOp.parse({ type: 'setMeta', title: 'Mein ' })).toEqual({
      type: 'setMeta',
      title: 'Mein ',
    });
    expect(QuizOp.safeParse({ type: 'setMeta', title: '  ' }).success).toBe(false);
  });

  it('enforces the limits of the document', () => {
    const tooLong = 'x'.repeat(QUIZ_LIMITS.text + 1);
    expect(
      QuizOp.safeParse({ type: 'setQuestion', questionId: 'q', prompt: { text: tooLong } }).success,
    ).toBe(false);
    expect(QuizOp.safeParse({ type: 'renameRound', roundId: 'bad id', name: 'x' }).success).toBe(
      false,
    );
    expect(QuizOp.safeParse({ type: 'dropTable' }).success).toBe(false);
  });
});

describe('properties', () => {
  const intents = (maxLength: number) =>
    fc.array(opIntent, { minLength: Math.floor(maxLength / 3), maxLength, size: 'max' });

  it('random edits keep the document valid and in canonical form', () => {
    fc.assert(
      fc.property(startQuiz, intents(60), (start, list) => {
        const newId = sequentialIds('n');
        let quiz = start();
        for (const intent of list) {
          const op = QuizOp.parse(resolveIntent(quiz, intent, newId));
          const result = applyOp(quiz, op);
          if (!result.ok) continue;
          quiz = result.quiz;
          expect(QuizDoc.parse(quiz.doc)).toEqual(quiz.doc);
        }
      }),
      { numRuns: 100 },
    );
  });

  it('lenient application equals applying op by op and skipping failures', () => {
    fc.assert(
      fc.property(startQuiz, intents(30), fc.array(fc.nat()), (makeStart, list, repeats) => {
        const newId = sequentialIds('n');
        const start = makeStart();
        // All resolved against the start, so later ops may hit what earlier ones removed;
        // some are sent again at the end, as after a reconnect.
        const resolved = list.map((intent) => resolveIntent(start, intent, newId));
        const ops = [...resolved, ...repeats.map((n) => resolved[n % resolved.length]!)];
        let quiz = start;
        const applied: QuizOp[] = [];
        for (const op of ops) {
          const result = applyOp(quiz, op);
          if (!result.ok) continue;
          quiz = result.quiz;
          applied.push(op);
        }
        const lenient = applyOpsLenient(start, ops);
        expect(lenient.quiz).toEqual(quiz);
        expect(lenient.applied).toEqual(applied);
      }),
      { numRuns: 200 },
    );
  });

  it('applying an op a second time changes nothing more', () => {
    fc.assert(
      fc.property(startQuiz, intents(40), (start, list) => {
        const newId = sequentialIds('n');
        let quiz = start();
        for (const intent of list) {
          const op = resolveIntent(quiz, intent, newId);
          const once = applyOp(quiz, op);
          if (!once.ok) continue;
          const twice = applyOp(once.quiz, op);
          if (twice.ok) expect(twice.quiz).toEqual(once.quiz);
          quiz = once.quiz;
        }
      }),
      { numRuns: 200 },
    );
  });
});
