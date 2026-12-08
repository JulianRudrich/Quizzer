import { youtubeWatchUrl, type YoutubeInspectResponse } from '@quizzer/shared';
import { z } from 'zod';

const OEMBED_URL = 'https://www.youtube.com/oembed';
const TIMEOUT_MS = 5000;
/** Answers are kept this long; an author tries the same link again and again while editing. */
const CACHE_MS = 60 * 60 * 1000;
const CACHE_LIMIT = 500;

const OEmbed = z.object({ title: z.string(), author_name: z.string().default('') });

/**
 * Asks YouTube's oEmbed endpoint (no API key needed) whether a video may be embedded, and what
 * it is called. 401/403 means embedding is off (or the video is private), 400/404 that there
 * is no such video. If YouTube cannot be reached, the answer is `unknown` (not cached).
 */
export class YoutubeInspector {
  private readonly cache = new Map<string, { at: number; result: YoutubeInspectResponse }>();

  constructor(
    private readonly now: () => number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async inspect(videoId: string): Promise<YoutubeInspectResponse> {
    const cached = this.cache.get(videoId);
    if (cached && this.now() - cached.at < CACHE_MS) return cached.result;
    const result = await this.ask(videoId);
    if (result.status !== 'unknown') {
      this.cache.delete(videoId);
      if (this.cache.size >= CACHE_LIMIT) {
        const oldest = this.cache.keys().next().value;
        if (oldest !== undefined) this.cache.delete(oldest);
      }
      this.cache.set(videoId, { at: this.now(), result });
    }
    return result;
  }

  private async ask(videoId: string): Promise<YoutubeInspectResponse> {
    const params = new URLSearchParams({ format: 'json', url: youtubeWatchUrl(videoId) });
    let res: Response;
    try {
      res = await this.fetchImpl(`${OEMBED_URL}?${params.toString()}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { status: 'unknown' };
    }
    if (res.status === 401 || res.status === 403) return { status: 'notEmbeddable' };
    if (res.status === 400 || res.status === 404) return { status: 'notFound' };
    if (!res.ok) return { status: 'unknown' };
    try {
      const body = OEmbed.parse(await res.json());
      return { status: 'ok', title: body.title, author: body.author_name };
    } catch {
      return { status: 'unknown' };
    }
  }
}
