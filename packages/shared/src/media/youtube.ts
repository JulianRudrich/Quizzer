import { z } from 'zod';
import { QUIZ_LIMITS, YoutubeVideoId } from '../quiz/schema';

/** What a YouTube link points to: the video and, if the link says so, where it starts. */
export interface YoutubeLink {
  videoId: string;
  startMs?: number;
}

const VIDEO_ID = /^[\w-]{11}$/;

/** Hosts whose links name the video in the path (`/embed/…`, `/shorts/…`) or in `?v=`. */
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

const PATH_PREFIXES = ['embed', 'shorts', 'live', 'v', 'e'];

/** "90", "90s", "1m30s", "1h2m3s" → ms; null if it is none of these. */
export function parseYoutubeTime(value: string): number | null {
  const plain = /^(\d+)s?$/.exec(value);
  if (plain) return Number(plain[1]) * 1000;
  const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!parts || value === '') return null;
  const [, hours = '0', minutes = '0', seconds = '0'] = parts;
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000;
}

/**
 * Reads a YouTube link as people copy it (watch page, youtu.be, Shorts, embed, music, with
 * `t=` or `start=`), or a bare video ID. Null for anything else.
 */
export function parseYoutubeLink(input: string): YoutubeLink | null {
  const text = input.trim();
  if (VIDEO_ID.test(text)) return { videoId: text };
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const segments = url.pathname.split('/').filter(Boolean);
  let videoId: string | undefined;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = segments[0];
  } else if (YOUTUBE_HOSTS.has(host)) {
    if (segments[0] === 'watch') videoId = url.searchParams.get('v') ?? undefined;
    else if (segments[0] && PATH_PREFIXES.includes(segments[0])) videoId = segments[1];
  }
  if (!videoId || !VIDEO_ID.test(videoId)) return null;

  const fragment = new URLSearchParams(url.hash.slice(1));
  const time = url.searchParams.get('t') ?? url.searchParams.get('start') ?? fragment.get('t');
  const startMs = time === null ? null : parseYoutubeTime(time);
  return startMs !== null && startMs > 0 && startMs <= QUIZ_LIMITS.clipMs
    ? { videoId, startMs }
    : { videoId };
}

/** The watch page of a video (for the editor's link to it). */
export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

/** `POST /api/media/youtube/inspect`: may the video be embedded, and what is it called? */
export const YoutubeInspectRequest = z.object({ videoId: YoutubeVideoId });
export type YoutubeInspectRequest = z.infer<typeof YoutubeInspectRequest>;

/**
 * `ok`: it can be embedded (title and channel for the editor only; players never get them).
 * `notEmbeddable`: its owner does not allow embedding. `notFound`: removed, private or a
 * wrong ID. `unknown`: YouTube could not be asked.
 */
export const YoutubeInspectResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), title: z.string(), author: z.string() }),
  z.object({ status: z.enum(['notEmbeddable', 'notFound', 'unknown']) }),
]);
export type YoutubeInspectResponse = z.infer<typeof YoutubeInspectResponse>;
