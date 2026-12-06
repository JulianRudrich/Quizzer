import { QuizDoc, type QuizClip, type QuizQuestion, type QuizSettings } from '@quizzer/shared';
import type { MediaUrlResolver, ProjectionContext } from '../project';
import type { MediaInfo } from '../types';

/**
 * Test quizzes with predictable IDs (`r0`, `r0c1`, `r0c1q2`) and a token in every text, so a
 * test can search a view for anything that must stay secret:
 * round names «R:r0», category names «C:r0c1», prompts «P:…», answers «A:…», notes «N:…».
 * Media IDs contain the question ID (`img-p-r0c1q2`, `aud-a-r0c1q2`, …).
 */

export interface RoundSpec {
  categories: number;
  rowPoints: number[];
}

type DeepPartialSettings = Partial<Omit<QuizSettings, 'buzzer' | 'scoring'>> & {
  buzzer?: Partial<QuizSettings['buzzer']>;
  scoring?: Partial<QuizSettings['scoring']>;
};

export interface FixtureOptions {
  rounds?: RoundSpec[];
  settings?: DeepPartialSettings;
  /** Give questions images, clips and YouTube videos on both sides. */
  media?: boolean;
}

export const DEFAULT_ROUNDS: RoundSpec[] = [
  { categories: 2, rowPoints: [100, 200] },
  { categories: 2, rowPoints: [200, 400] },
];

export function youtubeIdFor(questionId: string): string {
  return `Y${questionId}__________`.slice(0, 11);
}

function mediaQuestion(id: string, variant: number): Partial<QuizQuestion> {
  const promptClips: QuizClip[] = [
    { kind: 'audio', mediaId: `aud-p-${id}`, startMs: 1000, endMs: 6000 },
    { kind: 'video', mediaId: `vid-p-${id}`, hideVideo: true },
    { kind: 'youtube', videoId: youtubeIdFor(id), startMs: 0, endMs: 10_000, hideVideo: false },
  ];
  return {
    prompt: {
      text: `«P:${id}»`,
      image: { mediaId: `img-p-${id}`, reveal: variant % 2 === 0 ? 'blur' : 'none', steps: 3 },
      clip: promptClips[variant % promptClips.length],
    },
    answer: {
      text: `«A:${id}»`,
      image: { mediaId: `img-a-${id}`, reveal: 'none', steps: 4 },
      clip: { kind: 'audio', mediaId: `aud-a-${id}` },
    },
  };
}

export function buildQuiz(options: FixtureOptions = {}): QuizDoc {
  const rounds = options.rounds ?? DEFAULT_ROUNDS;
  let variant = 0;
  return QuizDoc.parse({
    schemaVersion: 1,
    settings: options.settings ?? {},
    rounds: rounds.map((round, r) => ({
      id: `r${r}`,
      name: `«R:r${r}»`,
      rowPoints: round.rowPoints,
      categories: Array.from({ length: round.categories }, (_, c) => ({
        id: `r${r}c${c}`,
        name: `«C:r${r}c${c}»`,
        questions: round.rowPoints.map((_, q) => {
          const id = `r${r}c${c}q${q}`;
          const base = {
            id,
            prompt: { text: `«P:${id}»` },
            answer: { text: `«A:${id}»` },
            hostNotes: `«N:${id}»`,
          };
          return options.media ? { ...base, ...mediaQuestion(id, variant++) } : base;
        }),
      })),
    })),
  });
}

/** Durations for every audio/video file a media fixture references. */
export function fixtureMediaInfo(quiz: QuizDoc): MediaInfo {
  const info: Record<string, { durationMs: number | null }> = {};
  for (const round of quiz.rounds) {
    for (const category of round.categories) {
      for (const question of category.questions) {
        for (const side of [question.prompt, question.answer]) {
          if (side.clip && side.clip.kind !== 'youtube')
            info[side.clip.mediaId] = { durationMs: 30_000 };
        }
      }
    }
  }
  return info;
}

export const fakeMediaUrl: MediaUrlResolver = (mediaId, variant) =>
  `/m/${mediaId}/${variant}?s=sig`;

export function projectionContext(quiz: QuizDoc, media?: MediaInfo): ProjectionContext {
  return { quiz, media, mediaUrl: fakeMediaUrl };
}
