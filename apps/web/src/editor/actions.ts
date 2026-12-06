import {
  createId,
  createRound,
  DINOPARDY_ROW_POINTS,
  type IdFactory,
  QUIZ_LIMITS,
  type QuizDoc,
  type QuizOp,
  type QuizRound,
} from '@quizzer/shared';

/**
 * Builders for the edits that need more than the input value: new IDs, the shape of a round
 * or the points of the other rows. The editor hands the result to `session.edit`.
 */

type Op<T extends QuizOp['type']> = Extract<QuizOp, { type: T }>;

const NEW_ROUND_CATEGORIES = 6;

/** A round in the classic shape; its points grow with its position like in the original. */
export function addRound(doc: QuizDoc, newId: IdFactory = createId): Op<'addRound'> {
  const index = doc.rounds.length;
  return {
    type: 'addRound',
    index,
    round: createRound(
      {
        name: `Runde ${index + 1}`,
        rowPoints: DINOPARDY_ROW_POINTS.map((points) => points * (index + 1)),
        categoryNames: Array.from({ length: NEW_ROUND_CATEGORIES }, () => ''),
      },
      newId,
    ),
  };
}

export function addCategory(round: QuizRound, newId: IdFactory = createId): Op<'addCategory'> {
  return {
    type: 'addCategory',
    roundId: round.id,
    index: round.categories.length,
    category: { id: newId(), name: '', questionIds: round.rowPoints.map(() => newId()) },
  };
}

/** Points for a new last row: one step more than the last row (100 more if there is no step). */
export function nextRowPoints(rowPoints: readonly number[]): number {
  const last = rowPoints.at(-1) ?? 0;
  const before = rowPoints.at(-2);
  const step = before !== undefined && last > before ? last - before : 100;
  return Math.min(last + step, QUIZ_LIMITS.points);
}

export function addRow(round: QuizRound, newId: IdFactory = createId): Op<'addRow'> {
  return {
    type: 'addRow',
    roundId: round.id,
    index: round.rowPoints.length,
    points: nextRowPoints(round.rowPoints),
    questionIds: Object.fromEntries(round.categories.map((category) => [category.id, newId()])),
  };
}

/** Rows are named by one of their questions, so the op still hits the right row after moves. */
export function removeRow(round: QuizRound, row: number): Op<'removeRow'> | null {
  const question = round.categories[0]?.questions[row];
  return question ? { type: 'removeRow', questionId: question.id } : null;
}

export function setRowPoints(round: QuizRound, row: number, points: number): Op<'setRowPoints'> {
  return {
    type: 'setRowPoints',
    roundId: round.id,
    rowPoints: round.rowPoints.map((current, index) => (index === row ? points : current)),
  };
}

/** Where a question is in the document. */
export interface QuestionLocation {
  round: QuizRound;
  roundIndex: number;
  categoryIndex: number;
  row: number;
}

export function locateQuestion(doc: QuizDoc, questionId: string): QuestionLocation | null {
  for (const [roundIndex, round] of doc.rounds.entries()) {
    for (const [categoryIndex, category] of round.categories.entries()) {
      const row = category.questions.findIndex((question) => question.id === questionId);
      if (row !== -1) return { round, roundIndex, categoryIndex, row };
    }
  }
  return null;
}
