import type { QuizClip, QuizDoc, QuizImage, QuizSide } from './schema';

/** What the server knows about an uploaded file. */
export interface MediaStatus {
  kind: 'image' | 'audio' | 'video';
  status: 'processing' | 'ready' | 'failed';
  durationMs: number | null;
}

export type PlayIssueCode =
  /** No question has any content at all. */
  | 'NO_CONTENT'
  | 'EMPTY_PROMPT'
  | 'EMPTY_ANSWER'
  /** A referenced file does not exist (any more). */
  | 'MEDIA_MISSING'
  | 'MEDIA_PROCESSING'
  | 'MEDIA_FAILED'
  /** E.g. an audio file in an image slot. */
  | 'MEDIA_KIND'
  /** The clip starts after the end of the file. */
  | 'CLIP_START'
  /** The clip ends after the end of the file. */
  | 'CLIP_END';

export interface PlayIssue {
  level: 'error' | 'warning';
  code: PlayIssueCode;
  roundIndex?: number;
  categoryIndex?: number;
  rowIndex?: number;
  questionId?: string;
  side?: 'prompt' | 'answer';
}

export interface PlayCheck {
  /** Errors block opening a lobby. */
  errors: PlayIssue[];
  warnings: PlayIssue[];
}

function isEmpty(side: QuizSide): boolean {
  return side.text.trim() === '' && !side.image && !side.clip;
}

/**
 * Checks whether a quiz can be played. Empty questions or answers are only warnings (the
 * original showed a placeholder text); missing, failed or unfinished media are errors.
 */
export function validateForPlay(
  doc: QuizDoc,
  media: Readonly<Record<string, MediaStatus>> = {},
): PlayCheck {
  const errors: PlayIssue[] = [];
  const warnings: PlayIssue[] = [];
  let anyContent = false;

  doc.rounds.forEach((round, roundIndex) => {
    round.categories.forEach((category, categoryIndex) => {
      category.questions.forEach((question, rowIndex) => {
        const where = { roundIndex, categoryIndex, rowIndex, questionId: question.id };
        const promptEmpty = isEmpty(question.prompt);
        if (!promptEmpty) anyContent = true;
        if (promptEmpty)
          warnings.push({ level: 'warning', code: 'EMPTY_PROMPT', ...where, side: 'prompt' });
        if (isEmpty(question.answer)) {
          warnings.push({ level: 'warning', code: 'EMPTY_ANSWER', ...where, side: 'answer' });
        }
        for (const side of ['prompt', 'answer'] as const) {
          const issues = checkSideMedia(question[side], media);
          for (const issue of issues) {
            (issue.level === 'error' ? errors : warnings).push({ ...issue, ...where, side });
          }
        }
      });
    });
  });

  if (!anyContent) errors.unshift({ level: 'error', code: 'NO_CONTENT' });
  return { errors, warnings };
}

function checkSideMedia(
  side: QuizSide,
  media: Readonly<Record<string, MediaStatus>>,
): Omit<PlayIssue, 'side'>[] {
  const issues: Omit<PlayIssue, 'side'>[] = [];
  if (side.image) issues.push(...checkFile(side.image, 'image', media));
  if (side.clip && side.clip.kind !== 'youtube') {
    const fileIssues = checkFile(side.clip, side.clip.kind, media);
    issues.push(...fileIssues);
    if (fileIssues.length === 0)
      issues.push(...checkRange(side.clip, media[side.clip.mediaId]?.durationMs ?? null));
  }
  return issues;
}

function checkFile(
  ref: QuizImage | Extract<QuizClip, { mediaId: string }>,
  kind: MediaStatus['kind'],
  media: Readonly<Record<string, MediaStatus>>,
): Omit<PlayIssue, 'side'>[] {
  const info = media[ref.mediaId];
  if (!info) return [{ level: 'error', code: 'MEDIA_MISSING' }];
  if (info.kind !== kind) return [{ level: 'error', code: 'MEDIA_KIND' }];
  if (info.status === 'processing') return [{ level: 'error', code: 'MEDIA_PROCESSING' }];
  if (info.status === 'failed') return [{ level: 'error', code: 'MEDIA_FAILED' }];
  return [];
}

/** Tolerance for clip ends slightly past the measured duration. */
const END_TOLERANCE_MS = 500;

function checkRange(clip: QuizClip, durationMs: number | null): Omit<PlayIssue, 'side'>[] {
  if (durationMs === null) return [];
  if ((clip.startMs ?? 0) >= durationMs) return [{ level: 'error', code: 'CLIP_START' }];
  if (clip.endMs !== undefined && clip.endMs > durationMs + END_TOLERANCE_MS) {
    return [{ level: 'warning', code: 'CLIP_END' }];
  }
  return [];
}
