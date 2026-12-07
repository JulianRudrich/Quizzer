import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  MEDIA_LIMITS,
  type MediaDto,
  type MediaUploadError,
  parseRevealVariant,
  type QuizImage,
  type RevealMode,
  type RevealStage,
  revealVariant,
} from '@quizzer/shared';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { fileTypeFromFile } from 'file-type';
import type { Db } from '../db/client';
import { media, type MediaKind, type MediaRow, type MediaVariants } from '../db/schema';
import { probeAv, probeImage } from './probe';
import {
  type MediaTools,
  type Processed,
  processAudio,
  processImage,
  processVideo,
} from './processor';
import { SerialQueue } from './queue';
import { renderReveal } from './reveal';
import { ProcessError } from './run';
import type { MediaSigner } from './signing';
import { isMediaId } from './statuses';
import type { MediaStorage } from './storage';

/** Why an upload was refused; `UPLOAD_ABORTED`: the client went away while sending it. */
export class MediaError extends Error {
  constructor(
    readonly code: MediaUploadError | 'UPLOAD_ABORTED',
    message: string,
  ) {
    super(message);
    this.name = 'MediaError';
  }
}

/** Why processing failed; stored in `media.error` and shown in the editor. */
export type MediaFailure = 'PROCESSING_FAILED' | 'MEDIA_TOO_LONG' | 'UPLOAD_LOST';

export interface UploadResult {
  media: MediaDto;
  /** false: the owner had uploaded the same file before; that one is returned. */
  created: boolean;
}

export interface MediaServiceOptions {
  db: Db;
  storage: MediaStorage;
  signer: MediaSigner;
  tools: MediaTools;
  quotaBytes: number;
  now: () => Date;
  log: FastifyBaseLogger;
}

/** Image types sharp reads; everything else that looks like media goes to ffprobe. */
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

/** Containers ffmpeg handles; whether a file is audio or video is decided by its streams. */
const AV_TYPES = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/aac',
  'audio/ogg',
  'audio/ogg; codecs=opus',
  'audio/opus',
  'audio/wav',
  'audio/flac',
  'audio/aiff',
  'audio/x-caf',
  'video/mp4',
  'video/x-m4v',
  'video/quicktime',
  'video/webm',
  'video/matroska',
  'video/ogg',
  'video/vnd.avi',
  'video/mpeg',
  'video/mp2t',
  'video/3gpp',
]);

interface Checked {
  kind: MediaKind;
  mime: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

const MB = 1024 * 1024;
const VARIANT_CACHE_LIMIT = 1000;

function tooLarge(limit: number): MediaError {
  return new MediaError('MEDIA_TOO_LARGE', `larger than ${Math.round(limit / MB)} MB`);
}

/** A failed probe means an unreadable file, unless the tool itself is missing or we stop. */
function unreadable(err: unknown): MediaError {
  if (err instanceof ProcessError && (err.kind === 'spawn' || err.kind === 'aborted')) throw err;
  return new MediaError('MEDIA_INVALID', 'the file cannot be read');
}

function isAbort(err: unknown, body: Readable): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return (
    body.readableAborted ||
    code === 'ERR_STREAM_PREMATURE_CLOSE' ||
    code === 'ECONNRESET' ||
    code === 'ECONNABORTED'
  );
}

/** File names are shown in the editor only; control characters and length are trimmed. */
export function cleanFileName(raw: string): string {
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    // Not URI-encoded; use as is.
  }
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .slice(0, 200);
}

/**
 * Uploads: received as a stream (hashed on the way, so the same file is stored once per owner),
 * checked by content, probed right away (so errors come back with the upload), then processed
 * one at a time in the background. Only processed variants are kept, never the original.
 */
export class MediaService {
  private readonly queue = new SerialQueue();
  private readonly abort = new AbortController();
  /** Variants of ready files: they never change, so serving them needs no query. */
  private readonly variantCache = new Map<string, MediaVariants>();
  private readonly settledListeners: Array<(mediaId: string) => Promise<void>> = [];
  /** Image stages being rendered right now, by target path (requests share the work). */
  private readonly rendering = new Map<string, Promise<void>>();
  /** Stages rendered ahead of time, one after the other. */
  private preparing: Promise<void> = Promise.resolve();

  constructor(private readonly options: MediaServiceOptions) {}

  private get db(): Db {
    return this.options.db;
  }

  /** Called whenever a file finished processing, successfully or not. */
  onSettled(listener: (mediaId: string) => Promise<void>): void {
    this.settledListeners.push(listener);
  }

  async upload(
    ownerId: string,
    body: Readable,
    name: string,
    declaredBytes: number | null,
  ): Promise<UploadResult> {
    if (declaredBytes !== null && declaredBytes > MEDIA_LIMITS.uploadBytes) {
      body.resume();
      throw tooLarge(MEDIA_LIMITS.uploadBytes);
    }
    const tmp = this.options.storage.tmpPath();
    try {
      const { sha256, bytes } = await this.receive(body, tmp);
      if (bytes === 0) throw new MediaError('MEDIA_TYPE', 'empty file');

      const existing = await this.findBySha(ownerId, sha256);
      if (existing && existing.status !== 'failed') {
        return { media: this.toDto(existing), created: false };
      }
      const checked = await this.check(tmp, bytes);
      const { row, created } = await this.insert(ownerId, existing, {
        name,
        sha256,
        bytes,
        checked,
      });
      if (!created) return { media: this.toDto(row), created: false };
      try {
        await this.options.storage.adoptUpload(tmp, row.id);
      } catch (err) {
        await this.fail(row.id, 'UPLOAD_LOST');
        throw err;
      }
      this.enqueue(row.id);
      return { media: this.toDto(row), created: true };
    } finally {
      // Gone already when the upload was adopted.
      await rm(tmp, { force: true });
    }
  }

  /** Every listed file that exists, as the editor sees it. */
  async list(ids: Iterable<string>): Promise<MediaDto[]> {
    const list = [...ids].filter(isMediaId);
    if (list.length === 0) return [];
    const rows = await this.db
      .select()
      .from(media)
      .where(inArray(media.id, list))
      .orderBy(asc(media.createdAt));
    return rows.map((row) => this.toDto(row));
  }

  /**
   * Where a variant of a ready file is on disk; null if there is none. The obscured stages of
   * an image (`blur-4-0` …) are rendered on first use and kept next to the image.
   */
  async variantFile(
    mediaId: string,
    variant: string,
  ): Promise<{ path: string; mime: string } | null> {
    if (!isMediaId(mediaId)) return null;
    const reveal = parseRevealVariant(variant);
    if (reveal) return this.revealFile(mediaId, reveal);
    let variants = this.variantCache.get(mediaId);
    if (!variants) {
      const [row] = await this.db
        .select({ status: media.status, variants: media.variants })
        .from(media)
        .where(eq(media.id, mediaId));
      if (!row || row.status !== 'ready') return null;
      variants = row.variants;
      if (this.variantCache.size >= VARIANT_CACHE_LIMIT) {
        const oldest = this.variantCache.keys().next().value;
        if (oldest !== undefined) this.variantCache.delete(oldest);
      }
      this.variantCache.set(mediaId, variants);
    }
    const entry = Object.hasOwn(variants, variant)
      ? variants[variant as keyof MediaVariants]
      : undefined;
    if (!entry) return null;
    return { path: this.options.storage.pathOf(mediaId, entry.file), mime: entry.mime };
  }

  /** The file of an obscured stage, rendered if it is not there yet; null if not an image. */
  private async revealFile(
    mediaId: string,
    stage: RevealStage,
  ): Promise<{ path: string; mime: string } | null> {
    const main = await this.variantFile(mediaId, 'main');
    if (!main?.mime.startsWith('image/')) return null;
    const { storage, log } = this.options;
    const path = storage.pathOf(mediaId, `${revealVariant(stage)}.webp`);
    if (!(await storage.exists(path))) {
      let pending = this.rendering.get(path);
      if (!pending) {
        pending = renderReveal(main.path, path, stage).finally(() => this.rendering.delete(path));
        this.rendering.set(path, pending);
      }
      try {
        await pending;
      } catch (err) {
        log.warn({ err, mediaId, stage }, 'rendering an image stage failed');
        return null;
      }
    }
    return { path, mime: 'image/webp' };
  }

  /**
   * Renders the obscured stages of these images ahead of time, one after the other, so they
   * show up at once when a question opens. Failures only cost the head start.
   */
  prepareReveals(images: Iterable<QuizImage>): void {
    for (const image of images) {
      if (image.reveal === 'none') continue;
      for (let stage = 0; stage < image.steps; stage++) {
        const variant = revealVariant({ mode: image.reveal, steps: image.steps, stage });
        this.preparing = this.preparing.then(async () => {
          if (this.abort.signal.aborted) return;
          await this.variantFile(image.mediaId, variant).catch(() => null);
        });
      }
    }
  }

  /** Signed URLs of an image's obscured stages for the editor's preview; null if no image. */
  async revealPreview(mediaId: string, mode: RevealMode, steps: number): Promise<string[] | null> {
    const main = await this.variantFile(mediaId, 'main');
    if (!main?.mime.startsWith('image/')) return null;
    const now = this.options.now().getTime();
    return Array.from({ length: steps }, (_, stage) =>
      this.options.signer.urlFor(mediaId, revealVariant({ mode, steps, stage }), now),
    );
  }

  /** Picks up files whose processing a restart interrupted. */
  async resume(): Promise<number> {
    const rows = await this.db
      .select({ id: media.id })
      .from(media)
      .where(eq(media.status, 'processing'))
      .orderBy(asc(media.createdAt));
    for (const row of rows) this.enqueue(row.id);
    return rows.length;
  }

  /** Settles once nothing is waiting for processing or rendering ahead of time (tests). */
  async idle(): Promise<void> {
    await this.queue.idle();
    await this.preparing;
  }

  /** Stops processing; interrupted files stay `processing` and continue after a restart. */
  async close(): Promise<void> {
    this.abort.abort();
    await this.queue.idle();
    await this.preparing;
  }

  toDto(row: MediaRow): MediaDto {
    const now = this.options.now().getTime();
    const url = (variant: keyof MediaVariants) =>
      row.status === 'ready' && row.variants[variant]
        ? this.options.signer.urlFor(row.id, variant, now)
        : null;
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      name: row.name,
      durationMs: row.durationMs,
      width: row.width,
      height: row.height,
      error: row.error,
      urls: { main: url('main'), thumb: url('thumb'), poster: url('poster') },
    };
  }

  // -------------------------------------------------------------------------------------------

  /** Writes the body to `path`, hashing and counting on the way. */
  private async receive(body: Readable, path: string): Promise<{ sha256: string; bytes: number }> {
    const hash = createHash('sha256');
    let bytes = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        bytes += chunk.length;
        if (bytes > MEDIA_LIMITS.uploadBytes) {
          callback(tooLarge(MEDIA_LIMITS.uploadBytes));
          return;
        }
        hash.update(chunk);
        callback(null, chunk);
      },
    });
    try {
      await pipeline(body, meter, createWriteStream(path, { flags: 'wx' }));
    } catch (err) {
      if (err instanceof MediaError) throw err;
      if (isAbort(err, body)) throw new MediaError('UPLOAD_ABORTED', 'upload incomplete');
      throw err;
    }
    return { sha256: hash.digest('hex'), bytes };
  }

  private async findBySha(ownerId: string, sha256: string): Promise<MediaRow | undefined> {
    const [row] = await this.db
      .select()
      .from(media)
      .where(and(eq(media.ownerId, ownerId), eq(media.sha256, sha256)));
    return row;
  }

  /** Type by content, then size, pixel and duration limits by kind. */
  private async check(path: string, bytes: number): Promise<Checked> {
    const type = await fileTypeFromFile(path);
    if (type && IMAGE_TYPES.has(type.mime)) {
      if (bytes > MEDIA_LIMITS.imageBytes) throw tooLarge(MEDIA_LIMITS.imageBytes);
      const probe = await probeImage(path).catch((err: unknown) => {
        throw unreadable(err);
      });
      if (probe.width * probe.height > MEDIA_LIMITS.imagePixels) {
        throw new MediaError('MEDIA_TOO_LARGE', 'too many pixels');
      }
      return {
        kind: 'image',
        mime: type.mime,
        width: probe.width,
        height: probe.height,
        durationMs: null,
      };
    }
    if (!type || !AV_TYPES.has(type.mime)) {
      throw new MediaError('MEDIA_TYPE', 'not an image, audio or video file');
    }

    const probe = await probeAv(this.options.tools.ffprobe, path).catch((err: unknown) => {
      throw unreadable(err);
    });
    const kind: MediaKind | null = probe.video ? 'video' : probe.audio ? 'audio' : null;
    if (kind === null) throw new MediaError('MEDIA_INVALID', 'no audio or video stream');
    const [maxBytes, maxMs] =
      kind === 'video'
        ? [MEDIA_LIMITS.videoBytes, MEDIA_LIMITS.videoDurationMs]
        : [MEDIA_LIMITS.audioBytes, MEDIA_LIMITS.audioDurationMs];
    if (bytes > maxBytes) throw tooLarge(maxBytes);
    if (probe.durationMs !== null && probe.durationMs > maxMs) {
      throw new MediaError('MEDIA_TOO_LONG', `longer than ${Math.round(maxMs / 60_000)} minutes`);
    }
    return {
      kind,
      mime: type.mime,
      width: probe.video?.width ?? null,
      height: probe.video?.height ?? null,
      durationMs: probe.durationMs,
    };
  }

  /**
   * The row for a new upload, within the owner's quota. Uploads of one owner pass this one at
   * a time (advisory lock), so two parallel uploads cannot both squeeze into the last space.
   * A failed earlier upload of the same file is retried under its ID (quizzes may use it).
   */
  private async insert(
    ownerId: string,
    failed: MediaRow | undefined,
    upload: { name: string; sha256: string; bytes: number; checked: Checked },
  ): Promise<{ row: MediaRow; created: boolean }> {
    const { name, sha256, bytes, checked } = upload;
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${ownerId}, 0))`);
      const [usage] = await tx
        .select({ total: sql<string>`coalesce(sum(${media.sizeBytes}), 0)` })
        .from(media)
        .where(eq(media.ownerId, ownerId));
      if (Number(usage?.total ?? 0) + bytes > this.options.quotaBytes) {
        throw new MediaError('MEDIA_QUOTA', 'storage full');
      }

      const now = this.options.now();
      const values = {
        kind: checked.kind,
        status: 'processing' as const,
        name,
        sourceMime: checked.mime,
        sizeBytes: bytes,
        durationMs: checked.durationMs,
        width: checked.width,
        height: checked.height,
        variants: {},
        error: null,
        updatedAt: now,
      };
      if (failed) {
        const [row] = await tx
          .update(media)
          .set(values)
          .where(and(eq(media.id, failed.id), eq(media.status, 'failed')))
          .returning();
        if (row) return { row, created: true };
      }
      const [row] = await tx
        .insert(media)
        .values({ ownerId, sha256, createdAt: now, ...values })
        .onConflictDoNothing({ target: [media.ownerId, media.sha256] })
        .returning();
      if (row) return { row, created: true };
      // The same file arrived twice at once (or a retry raced us): use the other one.
      const [current] = await tx
        .select()
        .from(media)
        .where(and(eq(media.ownerId, ownerId), eq(media.sha256, sha256)));
      if (!current) throw new Error('media row vanished');
      return { row: current, created: false };
    });
  }

  private enqueue(mediaId: string): void {
    this.queue.push(() => this.process(mediaId));
  }

  private async process(mediaId: string): Promise<void> {
    const signal = this.abort.signal;
    if (signal.aborted) return;
    const [row] = await this.db.select().from(media).where(eq(media.id, mediaId));
    if (!row || row.status !== 'processing') return;
    const { storage, tools, log } = this.options;
    const src = storage.sourcePath(mediaId);
    if (!(await storage.exists(src))) return this.fail(mediaId, 'UPLOAD_LOST');

    const ctx = { tools, out: (file: string) => storage.pathOf(mediaId, file), signal };
    let result: Processed;
    try {
      if (row.kind === 'image') result = await processImage(ctx, src);
      else {
        const probe = await probeAv(tools.ffprobe, src, signal);
        result =
          row.kind === 'audio'
            ? await processAudio(ctx, src, probe)
            : await processVideo(ctx, src, probe);
      }
    } catch (err) {
      // Shutting down: the file stays `processing` and is picked up after the restart.
      if (signal.aborted) return;
      log.warn({ err, mediaId }, 'media processing failed');
      return this.fail(mediaId, 'PROCESSING_FAILED');
    }

    const maxMs =
      row.kind === 'video'
        ? MEDIA_LIMITS.videoDurationMs
        : row.kind === 'audio'
          ? MEDIA_LIMITS.audioDurationMs
          : null;
    if (maxMs !== null && result.durationMs !== null && result.durationMs > maxMs) {
      return this.fail(mediaId, 'MEDIA_TOO_LONG');
    }

    const files = Object.values(result.variants).map((variant) => variant.file);
    await storage.clean(mediaId, files);
    const sizeBytes = Object.values(result.variants).reduce((sum, v) => sum + v.bytes, 0);
    const [updated] = await this.db
      .update(media)
      .set({
        status: 'ready',
        variants: result.variants,
        durationMs: result.durationMs,
        width: result.width,
        height: result.height,
        sizeBytes,
        error: null,
        updatedAt: this.options.now(),
      })
      .where(and(eq(media.id, mediaId), eq(media.status, 'processing')))
      .returning({ id: media.id });
    // Deleted meanwhile: its files go too.
    if (!updated) await storage.clean(mediaId);
    await this.settled(mediaId);
  }

  private async fail(mediaId: string, error: MediaFailure): Promise<void> {
    await this.options.storage.clean(mediaId);
    await this.db
      .update(media)
      .set({ status: 'failed', error, variants: {}, sizeBytes: 0, updatedAt: this.options.now() })
      .where(and(eq(media.id, mediaId), eq(media.status, 'processing')));
    await this.settled(mediaId);
  }

  private async settled(mediaId: string): Promise<void> {
    for (const listener of this.settledListeners) {
      try {
        await listener(mediaId);
      } catch (err) {
        this.options.log.warn({ err, mediaId }, 'media listener failed');
      }
    }
  }
}
