import { rm, stat } from 'node:fs/promises';
import { MEDIA_LIMITS } from '@quizzer/shared';
import sharp from 'sharp';
import type { MediaVariants } from '../db/schema';
import { type AvProbe, probeAv } from './probe';
import { run } from './run';

/**
 * Turns an upload into what the app serves: images become WebP (at most 1920 px, with a
 * thumbnail), audio and video become MP3/AAC and H.264/AAC MP4 that every browser plays.
 * Files that already fit are only re-muxed. Metadata (EXIF, ID3 tags, cover art, chapters)
 * never survives.
 */

export interface MediaTools {
  ffmpeg: string;
  ffprobe: string;
}

export interface ProcessContext {
  tools: MediaTools;
  /** Where a variant goes: an absolute path for one of our file names. */
  out: (file: string) => string;
  /** Aborts running ffmpeg processes (server shutdown). */
  signal?: AbortSignal;
}

export interface Processed {
  variants: MediaVariants;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

type VariantName = keyof MediaVariants;
type SharpImage = ReturnType<typeof sharp>;

const IMAGE_MAX = 1920;
const POSTER_MAX = 1280;
const THUMB_MAX = 320;
const MINUTE = 60_000;

const FFMPEG_START = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error'];
const NO_METADATA = ['-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn'];

/** Fits into 1280 × 1280 (720p for landscape and portrait); x264 needs even sizes. */
const VIDEO_SCALE =
  "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease," +
  'scale=trunc(iw/2)*2:trunc(ih/2)*2';

/** Variants with the size of their files. */
async function sized(
  ctx: ProcessContext,
  files: Partial<Record<VariantName, { file: string; mime: string }>>,
): Promise<MediaVariants> {
  const variants: MediaVariants = {};
  for (const [name, entry] of Object.entries(files) as [
    VariantName,
    { file: string; mime: string },
  ][]) {
    variants[name] = { ...entry, bytes: (await stat(ctx.out(entry.file))).size };
  }
  return variants;
}

/** `main` (or `poster`) plus `thumb` as WebP. */
async function webpVariants(
  ctx: ProcessContext,
  input: SharpImage,
  mainName: 'main' | 'poster',
  mainMax: number,
): Promise<{ width: number; height: number }> {
  const fit = { fit: 'inside', withoutEnlargement: true } as const;
  const main = await input
    .clone()
    .resize({ width: mainMax, height: mainMax, ...fit })
    .webp({ quality: 82 })
    .toFile(ctx.out(`${mainName}.webp`));
  await input
    .clone()
    .resize({ width: THUMB_MAX, height: THUMB_MAX, ...fit })
    .webp({ quality: 72 })
    .toFile(ctx.out('thumb.webp'));
  return { width: main.width, height: main.height };
}

export async function processImage(ctx: ProcessContext, src: string): Promise<Processed> {
  // rotate() applies the EXIF orientation; sharp drops all metadata unless asked to keep it.
  const input = sharp(src, { limitInputPixels: MEDIA_LIMITS.imagePixels }).rotate();
  const { width, height } = await webpVariants(ctx, input, 'main', IMAGE_MAX);
  const variants = await sized(ctx, {
    main: { file: 'main.webp', mime: 'image/webp' },
    thumb: { file: 'thumb.webp', mime: 'image/webp' },
  });
  return { variants, width, height, durationMs: null };
}

export async function processAudio(
  ctx: ProcessContext,
  src: string,
  probe: AvProbe,
): Promise<Processed> {
  const codec = probe.audio?.codec;
  const [file, mime, codecArgs] =
    codec === 'mp3'
      ? ['main.mp3', 'audio/mpeg', ['-c:a', 'copy', '-id3v2_version', '0', '-f', 'mp3']]
      : codec === 'aac'
        ? ['main.m4a', 'audio/mp4', ['-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4']]
        : [
            'main.m4a',
            'audio/mp4',
            ['-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4'],
          ];
  await run(
    ctx.tools.ffmpeg,
    [
      ...FFMPEG_START,
      '-i',
      src,
      '-map',
      '0:a:0',
      '-vn',
      ...codecArgs,
      ...NO_METADATA,
      ctx.out(file),
    ],
    10 * MINUTE,
    ctx.signal,
  );
  const result = await probeAv(ctx.tools.ffprobe, ctx.out(file));
  return {
    variants: await sized(ctx, { main: { file, mime } }),
    width: null,
    height: null,
    durationMs: result.durationMs,
  };
}

export async function processVideo(
  ctx: ProcessContext,
  src: string,
  probe: AvProbe,
): Promise<Processed> {
  const video = probe.video;
  if (!video) throw new Error('no video stream');
  const copyVideo =
    video.codec === 'h264' &&
    (video.pixFmt === null || video.pixFmt === 'yuv420p') &&
    Math.max(video.width, video.height) <= IMAGE_MAX;
  const videoArgs = copyVideo
    ? ['-c:v', 'copy']
    : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p'];
  const filterArgs = copyVideo ? [] : ['-vf', VIDEO_SCALE];
  const audioArgs = !probe.audio
    ? []
    : probe.audio.codec === 'aac'
      ? ['-c:a', 'copy']
      : ['-c:a', 'aac', '-b:a', '160k'];
  const main = ctx.out('main.mp4');
  await run(
    ctx.tools.ffmpeg,
    [
      ...FFMPEG_START,
      '-i',
      src,
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      ...videoArgs,
      ...filterArgs,
      ...audioArgs,
      ...NO_METADATA,
      '-movflags',
      '+faststart',
      '-f',
      'mp4',
      main,
    ],
    (copyVideo ? 5 : 60) * MINUTE,
    ctx.signal,
  );
  const result = await probeAv(ctx.tools.ffprobe, main);

  // Poster and thumbnail from a frame one second in (or the middle of very short clips).
  const durationMs = result.durationMs ?? probe.durationMs ?? 0;
  const at = Math.min(1, durationMs / 2000).toFixed(3);
  const frame = ctx.out('frame.png');
  await run(
    ctx.tools.ffmpeg,
    [...FFMPEG_START, '-ss', at, '-i', main, '-frames:v', '1', '-f', 'image2', frame],
    MINUTE,
    ctx.signal,
  );
  await webpVariants(ctx, sharp(frame), 'poster', POSTER_MAX);
  await rm(frame, { force: true });

  return {
    variants: await sized(ctx, {
      main: { file: 'main.mp4', mime: 'video/mp4' },
      poster: { file: 'poster.webp', mime: 'image/webp' },
      thumb: { file: 'thumb.webp', mime: 'image/webp' },
    }),
    width: result.video?.width ?? video.width,
    height: result.video?.height ?? video.height,
    durationMs: result.durationMs,
  };
}
