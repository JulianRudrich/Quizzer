import { createId, type IdFactory } from '../ids';
import {
  defaultQuizSettings,
  QUIZ_SCHEMA_VERSION,
  type QuizCategory,
  type QuizDoc,
  type QuizQuestion,
  type QuizRound,
} from './schema';

/** Board layout of the original Dinopardy: base points per row, doubled in round 2. */
export const DINOPARDY_ROW_POINTS = [200, 300, 400, 500] as const;

export const DINOPARDY_CATEGORIES = [
  ['Geschichte', 'Geografie', 'Wissenschaft', 'Film & TV', 'Musik', 'Sport'],
  ['Allgemeinwissen', 'Natur', 'Technik', 'Kunst', 'Essen', 'Reisen'],
] as const;

export function createQuestion(newId: IdFactory = createId): QuizQuestion {
  return { id: newId(), prompt: { text: '' }, answer: { text: '' } };
}

export function createCategory(
  name: string,
  rows: number,
  newId: IdFactory = createId,
): QuizCategory {
  return {
    id: newId(),
    name,
    questions: Array.from({ length: rows }, () => createQuestion(newId)),
  };
}

export interface RoundSpec {
  name: string;
  rowPoints: readonly number[];
  categoryNames: readonly string[];
}

export function createRound(spec: RoundSpec, newId: IdFactory = createId): QuizRound {
  return {
    id: newId(),
    name: spec.name,
    rowPoints: [...spec.rowPoints],
    categories: spec.categoryNames.map((name) =>
      createCategory(name, spec.rowPoints.length, newId),
    ),
  };
}

/** A new quiz in the classic format: two rounds of 6 categories × 4 questions. */
export function createDinopardyTemplate(newId: IdFactory = createId): QuizDoc {
  return {
    schemaVersion: QUIZ_SCHEMA_VERSION,
    settings: defaultQuizSettings(),
    rounds: DINOPARDY_CATEGORIES.map((categoryNames, index) =>
      createRound(
        {
          name: `Runde ${index + 1}`,
          rowPoints: DINOPARDY_ROW_POINTS.map((points) => points * (index + 1)),
          categoryNames,
        },
        newId,
      ),
    ),
  };
}
