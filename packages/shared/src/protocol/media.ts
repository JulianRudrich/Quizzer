import { z } from 'zod';
import { ImageReveal } from '../quiz/schema';

const MB = 1024 * 1024;

/** Upload limits; the server enforces them, the editor checks sizes before uploading. */
export const MEDIA_LIMITS = {
  imageBytes: 15 * MB,
  audioBytes: 30 * MB,
  videoBytes: 300 * MB,
  /** The largest upload of any kind. */
  uploadBytes: 300 * MB,
  audioDurationMs: 30 * 60 * 1000,
  videoDurationMs: 15 * 60 * 1000,
  /** Images larger than this (width × height) are refused. */
  imagePixels: 50_000_000,
} as const;

/** What the editor's file pickers offer; the server decides by the file's content. */
export const MEDIA_ACCEPT = {
  image: 'image/jpeg,image/png,image/webp,image/gif,image/avif',
  clip: 'audio/*,video/*,.mp3,.m4a,.aac,.ogg,.opus,.wav,.flac,.mp4,.m4v,.mov,.webm,.mkv',
} as const;

/** Optional header of `POST /api/media`: the file name, URI-encoded (shown in the editor). */
export const MEDIA_NAME_HEADER = 'x-file-name';

export const MediaKind = z.enum(['image', 'audio', 'video']);
export type MediaKind = z.infer<typeof MediaKind>;

export const MediaState = z.enum(['processing', 'ready', 'failed']);
export type MediaState = z.infer<typeof MediaState>;

/** An uploaded file as the editor sees it; URLs are signed and only set once it is ready. */
export const MediaDto = z.object({
  id: z.string(),
  kind: MediaKind,
  status: MediaState,
  name: z.string(),
  durationMs: z.int().nullable(),
  width: z.int().nullable(),
  height: z.int().nullable(),
  /** Why processing failed. */
  error: z.string().nullable(),
  urls: z.object({
    main: z.string().nullable(),
    thumb: z.string().nullable(),
    poster: z.string().nullable(),
  }),
});
export type MediaDto = z.infer<typeof MediaDto>;

/** POST /api/media (the file as the raw request body): 201 new, 200 the same file again. */
export const MediaUploadResponse = z.object({ media: MediaDto });
export type MediaUploadResponse = z.infer<typeof MediaUploadResponse>;

/** GET /api/quizzes/:id/media: every file the quiz uses (authors only). */
export const QuizMediaResponse = z.object({ media: z.array(MediaDto) });
export type QuizMediaResponse = z.infer<typeof QuizMediaResponse>;

/** Why an upload was refused. */
export type MediaUploadError =
  /** Not an image, audio or video file the app can handle. */
  | 'MEDIA_TYPE'
  | 'MEDIA_TOO_LARGE'
  | 'MEDIA_TOO_LONG'
  /** The owner's storage is full. */
  | 'MEDIA_QUOTA'
  /** The file claims to be media but cannot be read. */
  | 'MEDIA_INVALID';

/** How an image is hidden before it is shown in full. */
export const RevealMode = ImageReveal.exclude(['none']);
export type RevealMode = z.infer<typeof RevealMode>;

/** One obscured stage: `blur-4-0` is the first, most hidden of four blur stages. */
export type RevealVariant = `${RevealMode}-${number}-${number}`;

export interface RevealStage {
  mode: RevealMode;
  /** Obscured stages in total (2–6); the image is shown in full after the last one. */
  steps: number;
  /** 0 is the most hidden. */
  stage: number;
}

export function revealVariant({ mode, steps, stage }: RevealStage): RevealVariant {
  return `${mode}-${steps}-${stage}`;
}

/** The stage a variant name stands for, or null if it is none. */
export function parseRevealVariant(name: string): RevealStage | null {
  const match = /^(blur|pixelate)-([2-6])-([0-5])$/.exec(name);
  if (!match) return null;
  const steps = Number(match[2]);
  const stage = Number(match[3]);
  return stage < steps ? { mode: match[1] as RevealMode, steps, stage } : null;
}

/** GET /api/quizzes/:id/media/:mediaId/reveal: the editor's preview of the stages. */
export const RevealPreviewQuery = z.object({
  mode: RevealMode,
  steps: z.coerce.number().int().min(2).max(6),
});
export type RevealPreviewQuery = z.infer<typeof RevealPreviewQuery>;

/** Signed URLs of the obscured stages, most hidden first. */
export const RevealPreviewResponse = z.object({ stages: z.array(z.string()) });
export type RevealPreviewResponse = z.infer<typeof RevealPreviewResponse>;
