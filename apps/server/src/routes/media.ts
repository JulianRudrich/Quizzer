import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import {
  MEDIA_NAME_HEADER,
  MediaUploadResponse,
  YoutubeInspectRequest,
  YoutubeInspectResponse,
} from '@quizzer/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireUser } from '../auth/plugin';
import { HttpError } from '../http/httpError';
import { parseRange } from '../media/range';
import { cleanFileName, MediaError, type MediaService } from '../media/service';
import { type MediaSigner, VARIANT_PATTERN } from '../media/signing';
import type { YoutubeInspector } from '../media/youtube';

const UPLOAD_STATUS: Record<MediaError['code'], number> = {
  MEDIA_TYPE: 415,
  MEDIA_TOO_LARGE: 413,
  MEDIA_QUOTA: 413,
  MEDIA_TOO_LONG: 422,
  MEDIA_INVALID: 422,
  UPLOAD_ABORTED: 400,
};

export interface MediaUploadRoutesOptions {
  media: MediaService;
}

export interface YoutubeRoutesOptions {
  youtube: YoutubeInspector;
}

/**
 * `POST /api/media/youtube/inspect`: whether a video can be played in the game, with its title
 * for the editor (only authors see it; players never get titles of YouTube clips).
 */
export const youtubeRoutes: FastifyPluginAsyncZod<YoutubeRoutesOptions> = async (
  app,
  { youtube },
) => {
  app.post(
    '/media/youtube/inspect',
    { schema: { body: YoutubeInspectRequest, response: { 200: YoutubeInspectResponse } } },
    async (request) => {
      requireUser(request);
      return youtube.inspect(request.body.videoId);
    },
  );
};

/** `POST /api/media`: the file is the raw request body, its name in `X-File-Name`. */
export const mediaUploadRoutes: FastifyPluginAsyncZod<MediaUploadRoutesOptions> = async (
  app,
  { media },
) => {
  // Whatever the type, the body stays a stream for the service (only inside this plugin).
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', (_request, payload, done) => done(null, payload));

  app.post(
    '/media',
    { schema: { response: { 200: MediaUploadResponse, 201: MediaUploadResponse } } },
    async (request, reply) => {
      const user = requireUser(request);
      const body = request.body as Readable | undefined;
      if (!body) throw new HttpError(415, 'MEDIA_TYPE', 'Send the file as the request body');
      const nameHeader = request.headers[MEDIA_NAME_HEADER];
      const name = cleanFileName(typeof nameHeader === 'string' ? nameHeader : '');
      const length = Number(request.headers['content-length']);
      try {
        const result = await media.upload(
          user.id,
          body,
          name,
          Number.isFinite(length) ? length : null,
        );
        return await reply.code(result.created ? 201 : 200).send({ media: result.media });
      } catch (err) {
        if (err instanceof MediaError) {
          throw new HttpError(UPLOAD_STATUS[err.code], err.code, err.message);
        }
        throw err;
      }
    },
  );
};

export interface MediaFileRoutesOptions {
  media: MediaService;
  signer: MediaSigner;
  now: () => Date;
}

const FileParams = z.object({ id: z.string(), variant: z.string() });
const FileQuery = z.object({ e: z.string().default(''), s: z.string().default('') });

function matchesEtag(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  return header
    .split(',')
    .map((tag) => tag.trim())
    .some((tag) => tag === '*' || tag === etag || tag === `W/${etag}`);
}

/**
 * `GET /m/<id>/<variant>?e=&s=`: processed files behind signed URLs (no session needed, so the
 * links work wherever the app is embedded). Byte ranges for seeking, ETags for revalidation;
 * cached privately until the link expires.
 */
export const mediaFileRoutes: FastifyPluginAsyncZod<MediaFileRoutesOptions> = async (
  app,
  { media, signer, now },
) => {
  app.route({
    method: ['GET', 'HEAD'],
    url: '/m/:id/:variant',
    schema: { params: FileParams, querystring: FileQuery },
    handler: async (request, reply) => {
      const { id, variant } = request.params;
      const nowMs = now().getTime();
      const expMs = VARIANT_PATTERN.test(variant)
        ? signer.verify(id, variant, request.query.e, request.query.s, nowMs)
        : null;
      if (expMs === null) throw new HttpError(403, 'FORBIDDEN', 'Invalid or expired link');
      const file = await media.variantFile(id, variant);
      const info = file && (await stat(file.path).catch(() => null));
      if (!file || !info) throw new HttpError(404, 'NOT_FOUND', 'Not found');

      const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
      reply
        .header('Accept-Ranges', 'bytes')
        .header('ETag', etag)
        .header(
          'Cache-Control',
          `private, max-age=${Math.floor((expMs - nowMs) / 1000)}, immutable`,
        )
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cross-Origin-Resource-Policy', 'same-origin');
      if (matchesEtag(request.headers['if-none-match'], etag)) return reply.code(304).send();

      const ifRange = request.headers['if-range'];
      const range =
        ifRange === undefined || ifRange === etag
          ? parseRange(request.headers.range, info.size)
          : null;
      if (range === 'unsatisfiable') {
        return reply.code(416).header('Content-Range', `bytes */${info.size}`).send();
      }
      const { start, end } = range ?? { start: 0, end: info.size - 1 };
      if (range) reply.code(206).header('Content-Range', `bytes ${start}-${end}/${info.size}`);
      reply.header('Content-Type', file.mime).header('Content-Length', String(end - start + 1));
      if (request.method === 'HEAD' || info.size === 0) return reply.send();
      return reply.send(createReadStream(file.path, { start, end }));
    },
  });
};
