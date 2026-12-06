import type { QuizCategory, QuizRound } from '@quizzer/shared';
import { de } from '../i18n/de';

/** Names may be empty; then the position stands in, like on the game board. */
export const roundLabel = (round: QuizRound, index: number) =>
  round.name.trim() || de.editor.rounds.fallback(index + 1);

export const categoryLabel = (category: QuizCategory, index: number) =>
  category.name.trim() || de.editor.board.categoryFallback(index + 1);
