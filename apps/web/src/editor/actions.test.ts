import { applyOp, createDinopardyTemplate, type EditableQuiz, QuizOp } from '@quizzer/shared';
import { describe, expect, it } from 'vitest';
import {
  addCategory,
  addRound,
  addRow,
  locateQuestion,
  nextRowPoints,
  removeRow,
  setRowPoints,
} from './actions';

function quiz(): EditableQuiz {
  let next = 0;
  return { title: 'Test', description: '', doc: createDinopardyTemplate(() => `id${next++}`) };
}

/** The op is valid on the wire and applies to the quiz. */
function apply(current: EditableQuiz, op: QuizOp): EditableQuiz {
  expect(QuizOp.parse(op)).toEqual(op);
  const result = applyOp(current, op);
  if (!result.ok) throw new Error(`op failed: ${result.code}`);
  return result.quiz;
}

describe('editor actions', () => {
  it('adds a round in the classic shape with growing points', () => {
    const before = quiz();
    const after = apply(before, addRound(before.doc));
    const round = after.doc.rounds[2]!;
    expect(round.name).toBe('Runde 3');
    expect(round.rowPoints).toEqual([600, 900, 1200, 1500]);
    expect(round.categories).toHaveLength(6);
    expect(round.categories.every((category) => category.questions.length === 4)).toBe(true);
  });

  it('adds a category with a question per row', () => {
    const before = quiz();
    const round = before.doc.rounds[0]!;
    const op = addCategory(round);
    const after = apply(before, op);
    expect(after.doc.rounds[0]!.categories.at(-1)).toMatchObject({ id: op.category.id, name: '' });
  });

  it('adds a row with the next points and removes it again', () => {
    const before = quiz();
    const added = apply(before, addRow(before.doc.rounds[1]!));
    const round = added.doc.rounds[1]!;
    expect(round.rowPoints).toEqual([400, 600, 800, 1000, 1200]);

    const removed = apply(added, removeRow(round, 4)!);
    expect(removed.doc.rounds[1]!.rowPoints).toEqual([400, 600, 800, 1000]);
    expect(removeRow(round, 9)).toBeNull();
  });

  it('continues the points of the last rows', () => {
    expect(nextRowPoints([200, 300, 400, 500])).toBe(600);
    expect(nextRowPoints([100, 200, 400])).toBe(600);
    expect(nextRowPoints([300])).toBe(400);
    expect(nextRowPoints([500, 500])).toBe(600);
    expect(nextRowPoints([99_950])).toBe(100_000);
  });

  it('changes the points of one row', () => {
    const before = quiz();
    const after = apply(before, setRowPoints(before.doc.rounds[0]!, 2, 450));
    expect(after.doc.rounds[0]!.rowPoints).toEqual([200, 300, 450, 500]);
  });

  it('finds a question', () => {
    const { doc } = quiz();
    const question = doc.rounds[1]!.categories[2]!.questions[3]!;
    expect(locateQuestion(doc, question.id)).toMatchObject({
      roundIndex: 1,
      categoryIndex: 2,
      row: 3,
    });
    expect(locateQuestion(doc, 'nope')).toBeNull();
  });
});
