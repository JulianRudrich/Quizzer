import sharp from 'sharp';
import { z } from 'zod';
import { run } from './run';

const PROBE_TIMEOUT_MS = 30_000;

const FfprobeOutput = z.object({
  streams: z
    .array(
      z.object({
        codec_type: z.string().optional(),
        codec_name: z.string().optional(),
        width: z.number().optional(),
        height: z.number().optional(),
        pix_fmt: z.string().optional(),
        duration: z.string().optional(),
        disposition: z.object({ attached_pic: z.number().optional() }).optional(),
      }),
    )
    .default([]),
  format: z
    .object({ format_name: z.string().optional(), duration: z.string().optional() })
    .default({}),
});

export interface AvProbe {
  /** ffprobe's container names, e.g. "mov,mp4,m4a,3gp,3g2,mj2". */
  formatName: string;
  durationMs: number | null;
  video: { codec: string; width: number; height: number; pixFmt: string | null } | null;
  audio: { codec: string } | null;
}

function seconds(value: string | undefined): number | null {
  if (value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Streams and duration of an audio or video file. Cover art does not count as video. */
export async function probeAv(
  ffprobe: string,
  path: string,
  signal?: AbortSignal,
): Promise<AvProbe> {
  const json = await run(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path],
    PROBE_TIMEOUT_MS,
    signal,
  );
  const data = FfprobeOutput.parse(JSON.parse(json));
  const video = data.streams.find(
    (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1 && s.width && s.height,
  );
  const audio = data.streams.find((s) => s.codec_type === 'audio');
  const durations = [
    seconds(data.format.duration),
    ...data.streams.map((s) => seconds(s.duration)),
  ].filter((d): d is number => d !== null);
  const duration = durations.length > 0 ? Math.max(...durations) : null;
  return {
    formatName: data.format.format_name ?? '',
    durationMs: duration === null ? null : Math.round(duration * 1000),
    video:
      video && video.width && video.height
        ? {
            codec: video.codec_name ?? '',
            width: video.width,
            height: video.height,
            pixFmt: video.pix_fmt ?? null,
          }
        : null,
    audio: audio ? { codec: audio.codec_name ?? '' } : null,
  };
}

export interface ImageProbe {
  width: number;
  height: number;
  format: string;
}

/** Size of an image as shown (EXIF rotation applied). */
export async function probeImage(path: string): Promise<ImageProbe> {
  const meta = await sharp(path).metadata();
  if (!meta.width || !meta.height) throw new Error('image without size');
  // Orientations 5–8 are rotated by 90°: width and height swap when shown.
  const rotated = (meta.orientation ?? 1) >= 5;
  return {
    width: rotated ? meta.height : meta.width,
    height: rotated ? meta.width : meta.height,
    format: meta.format,
  };
}
