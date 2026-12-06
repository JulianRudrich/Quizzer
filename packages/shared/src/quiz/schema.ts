import { z } from 'zod';
import { MAX_PLAYERS_LIMIT } from '../constants';

/**
 * The quiz document (stored as JSONB, always loaded as a whole). Questions and answers are
 * symmetric "sides" that can carry text, an image and a clip. All IDs are unique within the
 * document, so the game engine can address every question by its ID alone.
 */

export const QUIZ_SCHEMA_VERSION = 1;

export const QUIZ_LIMITS = {
  rounds: 5,
  categories: 8,
  rows: 8,
  text: 1000,
  hostNotes: 2000,
  name: 40,
  points: 100_000,
  title: 80,
  description: 500,
  /** Clip positions: at most 6 hours into a file. */
  clipMs: 6 * 60 * 60 * 1000,
} as const;

export const QuizId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, 'invalid id');

/** Title and description live next to the document (columns of the quiz), not inside it. */
export const QuizTitle = z.string().trim().min(1).max(QUIZ_LIMITS.title);
export const QuizDescription = z.string().max(QUIZ_LIMITS.description);

export const MediaId = QuizId;

export const YoutubeVideoId = z.string().regex(/^[\w-]{11}$/, 'invalid YouTube video id');

const ClipMs = z.int().min(0).max(QUIZ_LIMITS.clipMs);

export const ImageReveal = z.enum(['none', 'blur', 'pixelate']);
export type ImageReveal = z.infer<typeof ImageReveal>;

export const QuizImage = z.object({
  mediaId: MediaId,
  /** Show the image blurred or pixelated first and uncover it step by step. */
  reveal: ImageReveal.default('none'),
  /** Number of obscured stages before the full image. */
  steps: z.int().min(2).max(6).default(4),
});
export type QuizImage = z.infer<typeof QuizImage>;

const clipRange = {
  startMs: ClipMs.optional(),
  endMs: ClipMs.min(1).optional(),
};

export const QuizClip = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('audio'), mediaId: MediaId, ...clipRange }),
    z.object({
      kind: z.literal('video'),
      mediaId: MediaId,
      ...clipRange,
      /** Play only the sound (e.g. a music video in a music round). */
      hideVideo: z.boolean().default(false),
    }),
    z.object({
      kind: z.literal('youtube'),
      videoId: YoutubeVideoId,
      ...clipRange,
      hideVideo: z.boolean().default(false),
    }),
  ])
  .refine(
    (clip) => clip.startMs === undefined || clip.endMs === undefined || clip.endMs > clip.startMs,
    {
      message: 'endMs must be after startMs',
      path: ['endMs'],
    },
  );
export type QuizClip = z.infer<typeof QuizClip>;

export const QuizSide = z.object({
  text: z.string().max(QUIZ_LIMITS.text).default(''),
  image: QuizImage.optional(),
  clip: QuizClip.optional(),
});
export type QuizSide = z.infer<typeof QuizSide>;

export const QuizQuestion = z.object({
  id: QuizId,
  prompt: QuizSide.prefault({}),
  answer: QuizSide.prefault({}),
  /** Only the hosts see these, never the players. */
  hostNotes: z.string().max(QUIZ_LIMITS.hostNotes).optional(),
});
export type QuizQuestion = z.infer<typeof QuizQuestion>;

export const QuizCategory = z.object({
  id: QuizId,
  /** May be empty; clients then show "Kategorie N". */
  name: z.string().max(QUIZ_LIMITS.name).default(''),
  questions: z.array(QuizQuestion).min(1).max(QUIZ_LIMITS.rows),
});
export type QuizCategory = z.infer<typeof QuizCategory>;

export const QuizRound = z
  .object({
    id: QuizId,
    name: z.string().max(QUIZ_LIMITS.name).default(''),
    /** Points per row, top to bottom; every category has exactly one question per row. */
    rowPoints: z.array(z.int().min(0).max(QUIZ_LIMITS.points)).min(1).max(QUIZ_LIMITS.rows),
    categories: z.array(QuizCategory).min(1).max(QUIZ_LIMITS.categories),
  })
  .superRefine((round, ctx) => {
    round.categories.forEach((category, index) => {
      if (category.questions.length !== round.rowPoints.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['categories', index, 'questions'],
          message: `expected ${round.rowPoints.length} questions, one per row`,
        });
      }
    });
  });
export type QuizRound = z.infer<typeof QuizRound>;

export const ScoreFactor = z.number().min(-10).max(10);

/** Multipliers of a question's points; the defaults are the rules of the original Dinopardy. */
export const QuizScoring = z.object({
  correct: ScoreFactor.default(1),
  wrong: ScoreFactor.default(-0.5),
  buzzCorrect: ScoreFactor.default(0.5),
  buzzWrong: ScoreFactor.default(-0.25),
});
export type QuizScoring = z.infer<typeof QuizScoring>;

export const TurnRule = z.enum([
  /** Strictly in seat order, like the original. */
  'roundRobin',
  /** Whoever answers correctly picks next; if nobody does, the picker keeps the turn. */
  'correctPicks',
]);
export type TurnRule = z.infer<typeof TurnRule>;

export const MaxPlayers = z.int().min(2).max(MAX_PLAYERS_LIMIT);
/** Answer timer the host can start per question; 0 turns it off. */
export const AnswerTimerSec = z.int().min(0).max(300);
export const BuzzerWindowSec = z.int().min(3).max(120);

export const QuizSettings = z.object({
  maxPlayers: MaxPlayers.default(6),
  answerTimerSec: AnswerTimerSec.default(30),
  buzzer: z
    .object({
      enabled: z.boolean().default(true),
      windowSec: BuzzerWindowSec.default(30),
    })
    .prefault({}),
  scoring: QuizScoring.prefault({}),
  turnRule: TurnRule.default('roundRobin'),
});
export type QuizSettings = z.infer<typeof QuizSettings>;

export const QuizDoc = z
  .object({
    schemaVersion: z.literal(QUIZ_SCHEMA_VERSION),
    settings: QuizSettings.prefault({}),
    rounds: z.array(QuizRound).min(1).max(QUIZ_LIMITS.rounds),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    const check = (id: string, path: (string | number)[]) => {
      if (seen.has(id)) ctx.addIssue({ code: 'custom', path, message: `duplicate id "${id}"` });
      seen.add(id);
    };
    doc.rounds.forEach((round, r) => {
      check(round.id, ['rounds', r, 'id']);
      round.categories.forEach((category, c) => {
        check(category.id, ['rounds', r, 'categories', c, 'id']);
        category.questions.forEach((question, q) => {
          check(question.id, ['rounds', r, 'categories', c, 'questions', q, 'id']);
        });
      });
    });
  });
export type QuizDoc = z.infer<typeof QuizDoc>;

/** Settings with every default applied. */
export function defaultQuizSettings(): QuizSettings {
  return QuizSettings.parse({});
}
