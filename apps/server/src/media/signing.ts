import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RevealVariant } from '@quizzer/shared';

/**
 * What `/m/<id>/<variant>` serves; `blur-4-0` and the like are the stages of an obscured image
 * (see `parseRevealVariant`).
 */
export type MediaVariantName = 'main' | 'thumb' | 'poster' | RevealVariant;

export const VARIANT_PATTERN = /^(main|thumb|poster|(blur|pixelate)-[2-6]-[0-5])$/;

const HOUR_MS = 60 * 60 * 1000;

/**
 * Signed media URLs: `/m/<id>/<variant>?e=<expiry, unix seconds>&s=<HMAC-SHA256, base64url>`.
 * Whoever has a URL may load that one variant until it expires, and nothing else.
 */
export class MediaSigner {
  constructor(private readonly secret: string) {}

  private signature(mediaId: string, variant: string, exp: number): string {
    return createHmac('sha256', this.secret)
      .update(`${mediaId}/${variant}/${exp}`)
      .digest('base64url');
  }

  /** A URL valid until `expMs`, rounded up to whole seconds. */
  url(mediaId: string, variant: MediaVariantName, expMs: number): string {
    const exp = Math.ceil(expMs / 1000);
    return `/m/${mediaId}/${variant}?e=${exp}&s=${this.signature(mediaId, variant, exp)}`;
  }

  /**
   * A URL valid for at least `minMs`; the expiry is rounded up to the next full hour, so the
   * same file gets the same URL for a while and the browser cache keeps working.
   */
  urlFor(mediaId: string, variant: MediaVariantName, nowMs: number, minMs = 6 * HOUR_MS): string {
    return this.url(mediaId, variant, Math.ceil((nowMs + minMs) / HOUR_MS) * HOUR_MS);
  }

  /** Expiry in ms when the signature is valid and not expired yet, otherwise null. */
  verify(mediaId: string, variant: string, e: string, s: string, nowMs: number): number | null {
    if (!/^\d{1,12}$/.test(e)) return null;
    const exp = Number(e);
    if (exp * 1000 <= nowMs) return null;
    const expected = Buffer.from(this.signature(mediaId, variant, exp));
    const given = Buffer.from(s);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    return exp * 1000;
  }
}

/**
 * Signed URLs of one game: the same file keeps the same URL for hours, so views can be sent
 * again and again without the browsers reloading images or interrupting clips. A URL is
 * replaced once less than an hour of it is left.
 */
export class SignedUrlCache {
  private readonly urls = new Map<string, { url: string; expMs: number }>();

  constructor(
    private readonly signer: MediaSigner,
    private readonly now: () => number,
  ) {}

  get(mediaId: string, variant: MediaVariantName): string {
    const key = `${mediaId}/${variant}`;
    const now = this.now();
    const cached = this.urls.get(key);
    if (cached && cached.expMs - now > HOUR_MS) return cached.url;
    const expMs = Math.ceil((now + 6 * HOUR_MS) / HOUR_MS) * HOUR_MS;
    const url = this.signer.url(mediaId, variant, expMs);
    this.urls.set(key, { url, expMs });
    return url;
  }
}
