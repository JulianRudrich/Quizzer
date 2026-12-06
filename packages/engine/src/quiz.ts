import type { QuizClip, QuizDoc, QuizQuestion, QuizSide } from '@quizzer/shared';
import type { MediaInfo, MediaSlot } from './types';

export interface QuestionLocation {
  question: QuizQuestion;
  roundIndex: number;
  categoryIndex: number;
  rowIndex: number;
  points: number;
}

const indexCache = new WeakMap<QuizDoc, Map<string, QuestionLocation>>();

function indexQuiz(quiz: QuizDoc): Map<string, QuestionLocation> {
  let index = indexCache.get(quiz);
  if (!index) {
    index = new Map();
    quiz.rounds.forEach((round, roundIndex) => {
      round.categories.forEach((category, categoryIndex) => {
        category.questions.forEach((question, rowIndex) => {
          index!.set(question.id, {
            question,
            roundIndex,
            categoryIndex,
            rowIndex,
            points: round.rowPoints[rowIndex] ?? 0,
          });
        });
      });
    });
    indexCache.set(quiz, index);
  }
  return index;
}

export function locateQuestion(quiz: QuizDoc, questionId: string): QuestionLocation | undefined {
  return indexQuiz(quiz).get(questionId);
}

export function allQuestionIds(quiz: QuizDoc): string[] {
  return [...indexQuiz(quiz).keys()];
}

export function sideOf(question: QuizQuestion, slot: MediaSlot): QuizSide {
  return slot === 'prompt' ? question.prompt : question.answer;
}

export interface ClipBounds {
  startMs: number;
  /** null when neither the clip nor the media info knows the end (e.g. YouTube without endMs). */
  endMs: number | null;
}

export function clipBounds(clip: QuizClip, media: MediaInfo | undefined): ClipBounds {
  const startMs = clip.startMs ?? 0;
  if (clip.endMs !== undefined) return { startMs, endMs: clip.endMs };
  if (clip.kind === 'youtube') return { startMs, endMs: null };
  const duration = media?.[clip.mediaId]?.durationMs ?? null;
  return { startMs, endMs: duration !== null && duration > startMs ? duration : null };
}
