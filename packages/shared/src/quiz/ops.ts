import { z } from 'zod';
import {
  AnswerTimerSec,
  BuzzerWindowSec,
  MaxPlayers,
  QUIZ_LIMITS,
  QuizClip,
  QuizDescription,
  QuizId,
  QuizImage,
  QuizRound,
  ScoreFactor,
  TurnRule,
  type QuizDoc,
  type QuizQuestion,
  type QuizSide,
} from './schema';

/**
 * Edits of a quiz as operations. The editor applies them optimistically, the server applies
 * them in arrival order and forwards them to the other authors; both use the functions below.
 *
 * - Every op names its targets by ID, so it still means the same after concurrent edits.
 * - The client generates the IDs of new things, so an op gives the same result everywhere.
 * - Applying an op twice changes nothing more (setters, moves to a position, adds and removes
 *   of IDs), which makes resending after a lost connection harmless.
 * - An op whose target another author removed meanwhile fails and is skipped; per field the
 *   last writer wins.
 */

/** Upper bound for one batch the editor sends. */
export const MAX_OPS_PER_BATCH = 100;

const Name = z.string().max(QUIZ_LIMITS.name);
const Points = z.int().min(0).max(QUIZ_LIMITS.points);
/** Not trimmed: the editor sends what is in the input field, trailing space included. */
const TitleText = z
  .string()
  .max(QUIZ_LIMITS.title)
  .refine((title) => title.trim() !== '', 'title must not be empty');

export const SidePatch = z.object({
  text: z.string().max(QUIZ_LIMITS.text).optional(),
  /** null removes the image. */
  image: QuizImage.nullable().optional(),
  /** null removes the clip. */
  clip: QuizClip.nullable().optional(),
});
export type SidePatch = z.infer<typeof SidePatch>;

export const SettingsPatch = z.object({
  maxPlayers: MaxPlayers.optional(),
  answerTimerSec: AnswerTimerSec.optional(),
  buzzer: z
    .object({ enabled: z.boolean().optional(), windowSec: BuzzerWindowSec.optional() })
    .optional(),
  scoring: z
    .object({
      correct: ScoreFactor.optional(),
      wrong: ScoreFactor.optional(),
      buzzCorrect: ScoreFactor.optional(),
      buzzWrong: ScoreFactor.optional(),
    })
    .optional(),
  turnRule: TurnRule.optional(),
});
export type SettingsPatch = z.infer<typeof SettingsPatch>;

export const QuizOp = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('setMeta'),
    title: TitleText.optional(),
    description: QuizDescription.optional(),
  }),
  z.object({ type: z.literal('setSettings'), patch: SettingsPatch }),
  z.object({
    type: z.literal('setQuestion'),
    questionId: QuizId,
    prompt: SidePatch.optional(),
    answer: SidePatch.optional(),
    /** An empty string removes the notes. */
    hostNotes: z.string().max(QUIZ_LIMITS.hostNotes).optional(),
  }),
  /** Moves a question to another row of its category; the questions in between shift. */
  z.object({
    type: z.literal('moveQuestion'),
    questionId: QuizId,
    toRow: z
      .int()
      .min(0)
      .max(QUIZ_LIMITS.rows - 1),
  }),
  z.object({ type: z.literal('renameCategory'), categoryId: QuizId, name: Name }),
  z.object({
    type: z.literal('addCategory'),
    roundId: QuizId,
    index: z.int().min(0).max(QUIZ_LIMITS.categories),
    category: z.object({
      id: QuizId,
      name: Name,
      /** One new question per row of the round. */
      questionIds: z.array(QuizId).min(1).max(QUIZ_LIMITS.rows),
    }),
  }),
  z.object({
    type: z.literal('moveCategory'),
    categoryId: QuizId,
    toIndex: z
      .int()
      .min(0)
      .max(QUIZ_LIMITS.categories - 1),
  }),
  z.object({ type: z.literal('removeCategory'), categoryId: QuizId }),
  z.object({
    type: z.literal('addRow'),
    roundId: QuizId,
    index: z.int().min(0).max(QUIZ_LIMITS.rows),
    points: Points,
    /** New question ID for every category of the round, keyed by category ID. */
    questionIds: z.record(QuizId, QuizId),
  }),
  /** Removes the row of this question from its round (named by a question, not an index). */
  z.object({ type: z.literal('removeRow'), questionId: QuizId }),
  /** New points per row; the number of rows stays the same. */
  z.object({
    type: z.literal('setRowPoints'),
    roundId: QuizId,
    rowPoints: z.array(Points).min(1).max(QUIZ_LIMITS.rows),
  }),
  z.object({
    type: z.literal('addRound'),
    index: z.int().min(0).max(QUIZ_LIMITS.rounds),
    round: QuizRound,
  }),
  z.object({ type: z.literal('renameRound'), roundId: QuizId, name: Name }),
  z.object({
    type: z.literal('moveRound'),
    roundId: QuizId,
    toIndex: z
      .int()
      .min(0)
      .max(QUIZ_LIMITS.rounds - 1),
  }),
  z.object({ type: z.literal('removeRound'), roundId: QuizId }),
]);
export type QuizOp = z.infer<typeof QuizOp>;

/** Everything the editor changes: the document plus title and description. */
export interface EditableQuiz {
  title: string;
  description: string;
  doc: QuizDoc;
}

export type OpErrorCode =
  /** A target no longer exists, e.g. another author removed it. */
  | 'NOT_FOUND'
  /** A new ID is already taken. */
  | 'DUPLICATE_ID'
  /** Too many or too few rounds, categories or rows. */
  | 'LIMIT'
  /** The op does not fit the document, e.g. missing IDs for new questions. */
  | 'INVALID';

export type OpResult = { ok: true; quiz: EditableQuiz } | { ok: false; code: OpErrorCode };

// `mutate` checks everything before it changes anything, so a failed op leaves the copy
// untouched and several ops can share one copy.

export function applyOp(quiz: EditableQuiz, op: QuizOp): OpResult {
  return applyOps(quiz, [op]);
}

/** Applies ops in order; all or nothing. */
export function applyOps(quiz: EditableQuiz, ops: readonly QuizOp[]): OpResult {
  const next = structuredClone(quiz);
  for (const op of ops) {
    const code = mutate(next, op);
    if (code !== undefined) return { ok: false, code };
  }
  return { ok: true, quiz: next };
}

/**
 * Applies the ops that still fit and skips the others, e.g. edits of a category another author
 * removed meanwhile. The server applies batches like this, so a conflict costs only the ops
 * it concerns. Returns the ops that took effect.
 */
export function applyOpsLenient(
  quiz: EditableQuiz,
  ops: readonly QuizOp[],
): { quiz: EditableQuiz; applied: QuizOp[] } {
  const next = structuredClone(quiz);
  const applied = ops.filter((op) => mutate(next, op) === undefined);
  return { quiz: next, applied };
}

// ---------------------------------------------------------------------------------------------

function emptyQuestion(id: string): QuizQuestion {
  return { id, prompt: { text: '' }, answer: { text: '' } };
}

function clamp(value: number, max: number): number {
  return Math.min(Math.max(value, 0), max);
}

function move<T>(items: T[], from: number, to: number): void {
  const [item] = items.splice(from, 1);
  if (item !== undefined) items.splice(clamp(to, items.length), 0, item);
}

function allIds(doc: QuizDoc): Set<string> {
  const ids = new Set<string>();
  for (const round of doc.rounds) {
    ids.add(round.id);
    for (const category of round.categories) {
      ids.add(category.id);
      for (const question of category.questions) ids.add(question.id);
    }
  }
  return ids;
}

/** True if all IDs are new to the document and distinct. */
function freshIds(doc: QuizDoc, ids: readonly string[]): boolean {
  const taken = allIds(doc);
  const seen = new Set<string>();
  for (const id of ids) {
    if (taken.has(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

function findRound(doc: QuizDoc, roundId: string) {
  const index = doc.rounds.findIndex((r) => r.id === roundId);
  const round = doc.rounds[index];
  return round ? { round, index } : undefined;
}

function findCategory(doc: QuizDoc, categoryId: string) {
  for (const round of doc.rounds) {
    const index = round.categories.findIndex((c) => c.id === categoryId);
    const category = round.categories[index];
    if (category) return { round, category, index };
  }
  return undefined;
}

function findQuestion(doc: QuizDoc, questionId: string) {
  for (const round of doc.rounds) {
    for (const category of round.categories) {
      const row = category.questions.findIndex((q) => q.id === questionId);
      const question = category.questions[row];
      if (question) return { round, category, question, row };
    }
  }
  return undefined;
}

function patchSide(side: QuizSide, patch: SidePatch): void {
  if (patch.text !== undefined) side.text = patch.text;
  // Copies, so the document never shares objects with an op.
  if (patch.image === null) delete side.image;
  else if (patch.image !== undefined) side.image = { ...patch.image };
  if (patch.clip === null) delete side.clip;
  else if (patch.clip !== undefined) side.clip = { ...patch.clip };
}

function mutate(quiz: EditableQuiz, op: QuizOp): OpErrorCode | undefined {
  const doc = quiz.doc;
  switch (op.type) {
    case 'setMeta':
      if (op.title !== undefined) quiz.title = op.title;
      if (op.description !== undefined) quiz.description = op.description;
      return undefined;

    case 'setSettings': {
      const { buzzer, scoring, ...rest } = op.patch;
      const settings = doc.settings;
      if (rest.maxPlayers !== undefined) settings.maxPlayers = rest.maxPlayers;
      if (rest.answerTimerSec !== undefined) settings.answerTimerSec = rest.answerTimerSec;
      if (rest.turnRule !== undefined) settings.turnRule = rest.turnRule;
      if (buzzer?.enabled !== undefined) settings.buzzer.enabled = buzzer.enabled;
      if (buzzer?.windowSec !== undefined) settings.buzzer.windowSec = buzzer.windowSec;
      if (scoring) {
        for (const key of ['correct', 'wrong', 'buzzCorrect', 'buzzWrong'] as const) {
          const value = scoring[key];
          if (value !== undefined) settings.scoring[key] = value;
        }
      }
      return undefined;
    }

    case 'setQuestion': {
      const found = findQuestion(doc, op.questionId);
      if (!found) return 'NOT_FOUND';
      if (op.prompt) patchSide(found.question.prompt, op.prompt);
      if (op.answer) patchSide(found.question.answer, op.answer);
      if (op.hostNotes === '') delete found.question.hostNotes;
      else if (op.hostNotes !== undefined) found.question.hostNotes = op.hostNotes;
      return undefined;
    }

    case 'moveQuestion': {
      const found = findQuestion(doc, op.questionId);
      if (!found) return 'NOT_FOUND';
      move(found.category.questions, found.row, op.toRow);
      return undefined;
    }

    case 'renameCategory': {
      const found = findCategory(doc, op.categoryId);
      if (!found) return 'NOT_FOUND';
      found.category.name = op.name;
      return undefined;
    }

    case 'addCategory': {
      const found = findRound(doc, op.roundId);
      if (!found) return 'NOT_FOUND';
      const { round } = found;
      if (round.categories.length >= QUIZ_LIMITS.categories) return 'LIMIT';
      if (op.category.questionIds.length !== round.rowPoints.length) return 'INVALID';
      if (!freshIds(doc, [op.category.id, ...op.category.questionIds])) return 'DUPLICATE_ID';
      round.categories.splice(clamp(op.index, round.categories.length), 0, {
        id: op.category.id,
        name: op.category.name,
        questions: op.category.questionIds.map(emptyQuestion),
      });
      return undefined;
    }

    case 'moveCategory': {
      const found = findCategory(doc, op.categoryId);
      if (!found) return 'NOT_FOUND';
      move(found.round.categories, found.index, op.toIndex);
      return undefined;
    }

    case 'removeCategory': {
      const found = findCategory(doc, op.categoryId);
      if (!found) return 'NOT_FOUND';
      if (found.round.categories.length <= 1) return 'LIMIT';
      found.round.categories.splice(found.index, 1);
      return undefined;
    }

    case 'addRow': {
      const found = findRound(doc, op.roundId);
      if (!found) return 'NOT_FOUND';
      const { round } = found;
      if (round.rowPoints.length >= QUIZ_LIMITS.rows) return 'LIMIT';
      const newIds = round.categories.map((category) => op.questionIds[category.id]);
      if (
        newIds.some((id) => id === undefined) ||
        Object.keys(op.questionIds).length !== newIds.length
      ) {
        return 'INVALID';
      }
      const ids = newIds as string[];
      if (!freshIds(doc, ids)) return 'DUPLICATE_ID';
      const index = clamp(op.index, round.rowPoints.length);
      round.rowPoints.splice(index, 0, op.points);
      round.categories.forEach((category, c) =>
        category.questions.splice(index, 0, emptyQuestion(ids[c]!)),
      );
      return undefined;
    }

    case 'removeRow': {
      const found = findQuestion(doc, op.questionId);
      if (!found) return 'NOT_FOUND';
      const { round, row } = found;
      if (round.rowPoints.length <= 1) return 'LIMIT';
      round.rowPoints.splice(row, 1);
      for (const category of round.categories) category.questions.splice(row, 1);
      return undefined;
    }

    case 'setRowPoints': {
      const found = findRound(doc, op.roundId);
      if (!found) return 'NOT_FOUND';
      if (op.rowPoints.length !== found.round.rowPoints.length) return 'INVALID';
      found.round.rowPoints = [...op.rowPoints];
      return undefined;
    }

    case 'addRound': {
      if (doc.rounds.length >= QUIZ_LIMITS.rounds) return 'LIMIT';
      const ids = [
        op.round.id,
        ...op.round.categories.flatMap((category) => [
          category.id,
          ...category.questions.map((q) => q.id),
        ]),
      ];
      if (!freshIds(doc, ids)) return 'DUPLICATE_ID';
      doc.rounds.splice(clamp(op.index, doc.rounds.length), 0, structuredClone(op.round));
      return undefined;
    }

    case 'renameRound': {
      const found = findRound(doc, op.roundId);
      if (!found) return 'NOT_FOUND';
      found.round.name = op.name;
      return undefined;
    }

    case 'moveRound': {
      const found = findRound(doc, op.roundId);
      if (!found) return 'NOT_FOUND';
      move(doc.rounds, found.index, op.toIndex);
      return undefined;
    }

    case 'removeRound': {
      const found = findRound(doc, op.roundId);
      if (!found) return 'NOT_FOUND';
      if (doc.rounds.length <= 1) return 'LIMIT';
      doc.rounds.splice(found.index, 1);
      return undefined;
    }
  }
}
