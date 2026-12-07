import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PlayerView } from '@quizzer/engine';
import {
  type Ack,
  createId,
  MEDIA_NAME_HEADER,
  type MediaDto,
  type MediaUploadResponse,
  QuizDoc,
  type QuizJoinResult,
  type QuizMediaResponse,
  type QuizOp,
  type QuizOpsResult,
  type QuizSummary,
  type RevealPreviewResponse,
} from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { media, quizzes } from '../src/db/schema';
import { mediaSigningSecret } from '../src/env';
import { probeAv } from '../src/media/probe';
import { run } from '../src/media/run';
import { MediaSigner } from '../src/media/signing';
import { GameClient, openLobby, smallQuiz, storeDoc } from './game-helpers';
import {
  createTestApp,
  devLogin,
  resetTables,
  TEST_MEDIA_DIR,
  type TestUser,
  testClock,
  testDatabase,
  testEnv,
} from './helpers';
import { type MediaFixtures, makeMediaFixtures } from './media-fixtures';
import { type ClientSocket, SocketPool } from './sockets';

const MB = 1024 * 1024;

let fixtures: MediaFixtures;
let database: Database;
beforeAll(async () => {
  database = testDatabase();
  fixtures = await makeMediaFixtures();
}, 60_000);
afterAll(() => database.close());

let app: App;
let clock: ReturnType<typeof testClock>;
let anna: TestUser;
let ben: TestUser;
let carl: TestUser;
const sockets = new SocketPool(() => app);

async function startApp(overrides: Record<string, string> = {}): Promise<void> {
  app = await createTestApp(testEnv({ DEV_LOGIN: 'true', ...overrides }), database, {
    now: clock.now,
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
}

/** The same database and media folder with a new server (a restart, or other settings). */
async function restart(overrides: Record<string, string> = {}): Promise<void> {
  sockets.closeAll();
  await app.close();
  await startApp(overrides);
}

beforeEach(async () => {
  await resetTables(database);
  clock = testClock();
  await startApp();
  anna = await devLogin(app, 'Anna');
  ben = await devLogin(app, 'Ben');
  carl = await devLogin(app, 'Carl');
});
afterEach(async () => {
  sockets.closeAll();
  await app.close();
});

function upload(
  user: TestUser | null,
  body: Buffer,
  name = 'datei',
  type = 'application/octet-stream',
) {
  return app.inject({
    method: 'POST',
    url: '/api/media',
    headers: {
      ...(user ? { cookie: user.cookie } : {}),
      'content-type': type,
      [MEDIA_NAME_HEADER]: encodeURIComponent(name),
    },
    payload: body,
  });
}

async function uploaded(user: TestUser, body: Buffer, name = 'datei'): Promise<MediaDto> {
  const res = await upload(user, body, name);
  expect(res.statusCode, res.body).toBe(201);
  return res.json<MediaUploadResponse>().media;
}

/** The stored row once nothing is waiting for processing any more. */
async function processed(id: string) {
  await app.media.idle();
  const [row] = await database.db.select().from(media).where(eq(media.id, id));
  if (!row) throw new Error('media row gone');
  return row;
}

/** The current DTO (with signed URLs), by uploading the same file again. */
async function current(user: TestUser, body: Buffer): Promise<MediaDto> {
  const res = await upload(user, body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<MediaUploadResponse>().media;
}

const filesOf = (id: string) => readdir(join(TEST_MEDIA_DIR, id)).then((files) => files.sort());
const pathOf = (id: string, file: string) => join(TEST_MEDIA_DIR, id, file);

const get = (url: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url, headers });

async function createQuiz(user: TestUser): Promise<QuizSummary> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/quizzes',
    headers: { cookie: user.cookie },
    payload: { title: 'Mit Bildern' },
  });
  return res.json<{ quiz: QuizSummary }>().quiz;
}

async function storedQuiz(quizId: string) {
  const [row] = await database.db.select().from(quizzes).where(eq(quizzes.id, quizId));
  if (!row) throw new Error('quiz gone');
  return { ...row, doc: QuizDoc.parse(row.doc) };
}

const firstQuestion = (doc: QuizDoc) => doc.rounds[0]!.categories[0]!.questions[0]!;

/** Sends one edit batch as `user` through the live editor; resolves with the applied ops. */
async function edit(user: TestUser, quizId: string, ops: QuizOp[]): Promise<QuizOp[]> {
  const socket: ClientSocket = await sockets.connect(user);
  const clientId = createId();
  const join = (await socket
    .timeout(5000)
    .emitWithAck('quiz:join', { quizId, clientId })) as Ack<QuizJoinResult>;
  expect(join.ok).toBe(true);
  const applied = new Promise<QuizOp[]>((resolve) => {
    socket.on('quiz:ops', (event) => {
      if (event.clientId === clientId) resolve(event.ops);
    });
  });
  const ack = (await socket
    .timeout(5000)
    .emitWithAck('quiz:ops', { quizId, clientId, batchId: 1, ops })) as Ack<QuizOpsResult>;
  expect(ack.ok).toBe(true);
  return applied;
}

const setImage = (questionId: string, mediaId: string, side: 'prompt' | 'answer' = 'prompt') =>
  ({
    type: 'setQuestion',
    questionId,
    [side]: { image: { mediaId, reveal: 'none', steps: 4 } },
  }) as QuizOp;

/** A media row in `processing` with its upload in place, as a restart would find it. */
async function interruptedUpload(owner: TestUser, body: Buffer): Promise<string> {
  const id = randomUUID();
  await mkdir(join(TEST_MEDIA_DIR, id), { recursive: true });
  await writeFile(pathOf(id, 'source'), body);
  await database.db.insert(media).values({
    id,
    ownerId: owner.id,
    kind: 'image',
    status: 'processing',
    sourceMime: 'image/png',
    sha256: randomUUID(),
    sizeBytes: body.length,
  });
  return id;
}

describe('uploading', () => {
  it('processes an image into WebP variants and serves them by signed link', async () => {
    const dto = await uploaded(anna, fixtures.png, 'Dino Foto.png');
    expect(dto).toMatchObject({
      kind: 'image',
      status: 'processing',
      name: 'Dino Foto.png',
      urls: { main: null, thumb: null, poster: null },
    });

    const row = await processed(dto.id);
    expect(row).toMatchObject({ status: 'ready', width: 64, height: 48, error: null });
    expect(row.variants).toMatchObject({
      main: { file: 'main.webp', mime: 'image/webp' },
      thumb: { file: 'thumb.webp', mime: 'image/webp' },
    });
    expect(row.sizeBytes).toBe(row.variants.main!.bytes + row.variants.thumb!.bytes);
    // The original is not kept.
    expect(await filesOf(dto.id)).toEqual(['main.webp', 'thumb.webp']);

    const ready = await current(anna, fixtures.png);
    expect(ready).toMatchObject({ id: dto.id, status: 'ready', urls: { poster: null } });
    expect(ready.urls.main).toMatch(new RegExp(`^/m/${dto.id}/main\\?e=\\d+&s=[\\w-]+$`));

    const res = await get(ready.urls.main!);
    expect(res.statusCode).toBe(200);
    expect(res.headers).toMatchObject({
      'content-type': 'image/webp',
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
    });
    expect(res.headers['cache-control']).toMatch(/^private, max-age=\d+, immutable$/);
    expect(res.rawPayload.equals(await readFile(pathOf(dto.id, 'main.webp')))).toBe(true);
    expect((await sharp(res.rawPayload).metadata()).format).toBe('webp');
    expect((await get(ready.urls.thumb!)).statusCode).toBe(200);
  });

  it('applies the EXIF orientation and drops all metadata', async () => {
    const dto = await uploaded(anna, fixtures.rotatedJpeg);
    expect(dto).toMatchObject({ width: 40, height: 60 });
    expect(await processed(dto.id)).toMatchObject({ status: 'ready', width: 40, height: 60 });
    const meta = await sharp(await readFile(pathOf(dto.id, 'main.webp'))).metadata();
    expect(meta).toMatchObject({ width: 40, height: 60 });
    expect(meta.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
  });

  it('keeps one copy of the same file per owner', async () => {
    const first = await uploaded(anna, fixtures.png);
    const again = await upload(anna, fixtures.png, 'anderer Name.png');
    expect(again.statusCode).toBe(200);
    expect(again.json<MediaUploadResponse>().media.id).toBe(first.id);
    const bens = await uploaded(ben, fixtures.png);
    expect(bens.id).not.toBe(first.id);
    await app.media.idle();
  });

  it('needs a login', async () => {
    expect((await upload(null, fixtures.png)).statusCode).toBe(401);
  });

  it('refuses files that are no media, broken files and empty uploads', async () => {
    const text = await upload(anna, Buffer.from('Hallo, ich bin kein Bild.'), 'a.png', 'image/png');
    expect(text.statusCode).toBe(415);
    expect(text.json()).toMatchObject({ code: 'MEDIA_TYPE' });

    const broken = Buffer.concat([fixtures.png.subarray(0, 40), Buffer.alloc(200, 7)]);
    const invalid = await upload(anna, broken);
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json()).toMatchObject({ code: 'MEDIA_INVALID' });

    expect((await upload(anna, Buffer.alloc(0))).json()).toMatchObject({ code: 'MEDIA_TYPE' });

    // Nothing was kept.
    expect(await database.db.select().from(media)).toEqual([]);
    expect(await readdir(join(TEST_MEDIA_DIR, 'tmp'))).toEqual([]);
  });

  it('refuses images over the size limit', async () => {
    const huge = Buffer.concat([fixtures.png, Buffer.alloc(16 * MB)]);
    const res = await upload(anna, huge, 'riesig.png', 'image/png');
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ code: 'MEDIA_TOO_LARGE' });
  });

  it('keeps every owner within their quota', async () => {
    await restart({ MEDIA_QUOTA_MB: '1' });
    const full = await upload(anna, fixtures.bigWav);
    expect(full.statusCode).toBe(413);
    expect(full.json()).toMatchObject({ code: 'MEDIA_QUOTA' });
    await uploaded(anna, fixtures.wav);
    await app.media.idle();
  });
});

describe('processing', () => {
  it('turns WAV into AAC', async () => {
    const dto = await uploaded(anna, fixtures.wav);
    expect(dto.kind).toBe('audio');
    const row = await processed(dto.id);
    expect(row.status).toBe('ready');
    expect(Object.keys(row.variants)).toEqual(['main']);
    expect(row.variants.main).toMatchObject({ file: 'main.m4a', mime: 'audio/mp4' });
    const probe = await probeAv('ffprobe', pathOf(dto.id, 'main.m4a'));
    expect(probe.audio?.codec).toBe('aac');
    expect(row.durationMs).toBeGreaterThan(900);
    expect(row.durationMs).toBeLessThan(1200);
  });

  it('keeps MP3 as MP3 but removes its tags', async () => {
    const dto = await uploaded(anna, fixtures.mp3);
    const row = await processed(dto.id);
    expect(row.variants.main).toMatchObject({ file: 'main.mp3', mime: 'audio/mpeg' });
    const tags = await run(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format_tags', '-of', 'json', pathOf(dto.id, 'main.mp3')],
      10_000,
    );
    expect(tags).not.toContain('Geheimer Titel');
  });

  it('re-muxes H.264 video and adds a poster and a thumbnail', async () => {
    const dto = await uploaded(anna, fixtures.h264);
    expect(dto).toMatchObject({ kind: 'video', width: 160, height: 120 });
    const row = await processed(dto.id);
    expect(row).toMatchObject({ status: 'ready', width: 160, height: 120 });
    expect(await filesOf(dto.id)).toEqual(['main.mp4', 'poster.webp', 'thumb.webp']);
    const probe = await probeAv('ffprobe', pathOf(dto.id, 'main.mp4'));
    expect(probe).toMatchObject({ video: { codec: 'h264' }, audio: { codec: 'aac' } });
    expect(row.durationMs).toBeGreaterThan(1800);

    const ready = await current(anna, fixtures.h264);
    expect(ready.urls.poster).toMatch(/^\/m\/[\w-]+\/poster\?/);
    expect((await get(ready.urls.poster!)).headers['content-type']).toBe('image/webp');
  });

  it('transcodes other video to H.264', async () => {
    const dto = await uploaded(anna, fixtures.mpeg4);
    const row = await processed(dto.id);
    expect(row.status).toBe('ready');
    const probe = await probeAv('ffprobe', pathOf(dto.id, 'main.mp4'));
    expect(probe.video).toMatchObject({ codec: 'h264', pixFmt: 'yuv420p', width: 160 });
    expect(probe.audio).toBeNull();
  });

  it('marks files it cannot process as failed and retries them on the next upload', async () => {
    await restart({ FFMPEG_PATH: '/nonexistent/ffmpeg' });
    const dto = await uploaded(anna, fixtures.wav);
    expect(await processed(dto.id)).toMatchObject({
      status: 'failed',
      error: 'PROCESSING_FAILED',
      sizeBytes: 0,
    });
    await expect(filesOf(dto.id)).rejects.toThrow();

    await restart();
    const retried = await upload(anna, fixtures.wav);
    expect(retried.statusCode).toBe(201);
    expect(retried.json<MediaUploadResponse>().media.id).toBe(dto.id);
    expect(await processed(dto.id)).toMatchObject({ status: 'ready', error: null });
  });

  it('continues after a restart', async () => {
    const id = await interruptedUpload(anna, fixtures.png);
    await restart();
    expect(await processed(id)).toMatchObject({ status: 'ready', width: 64 });
    expect(await filesOf(id)).toEqual(['main.webp', 'thumb.webp']);
  });
});

describe('serving', () => {
  async function readyAudio() {
    const dto = await uploaded(anna, fixtures.wav);
    const row = await processed(dto.id);
    const url = (await current(anna, fixtures.wav)).urls.main!;
    return { url, size: row.variants.main!.bytes };
  }

  it('answers byte ranges', async () => {
    const { url, size } = await readyAudio();
    const first = await get(url, { range: 'bytes=0-9' });
    expect(first.statusCode).toBe(206);
    expect(first.headers['content-range']).toBe(`bytes 0-9/${size}`);
    expect(first.rawPayload).toHaveLength(10);

    const tail = await get(url, { range: 'bytes=-4' });
    expect(tail.headers['content-range']).toBe(`bytes ${size - 4}-${size - 1}/${size}`);
    expect(tail.rawPayload).toHaveLength(4);

    const open = await get(url, { range: `bytes=${size - 2}-` });
    expect(open.rawPayload).toHaveLength(2);

    const beyond = await get(url, { range: `bytes=${size}-` });
    expect(beyond.statusCode).toBe(416);
    expect(beyond.headers['content-range']).toBe(`bytes */${size}`);

    // Several ranges are not supported: the whole file instead.
    const several = await get(url, { range: 'bytes=0-1,4-5' });
    expect(several.statusCode).toBe(200);
    expect(several.rawPayload).toHaveLength(size);

    const head = await app.inject({ method: 'HEAD', url });
    expect(head.statusCode).toBe(200);
    expect(head.headers['content-length']).toBe(String(size));
    expect(head.rawPayload).toHaveLength(0);
  });

  it('revalidates with ETags', async () => {
    const { url } = await readyAudio();
    const first = await get(url);
    const etag = first.headers.etag as string;
    expect(etag).toMatch(/^"[\w-]+"$/);
    expect((await get(url, { 'if-none-match': etag })).statusCode).toBe(304);
    // A stale If-Range sends the whole file.
    const stale = await get(url, { range: 'bytes=0-9', 'if-range': '"old"' });
    expect(stale.statusCode).toBe(200);
  });

  it('refuses forged, borrowed and expired links', async () => {
    const { url } = await readyAudio();
    const forged = url.replace(/s=[\w-]+/, 's=AAAA');
    expect((await get(forged)).statusCode).toBe(403);
    expect((await get(url.replace('/main?', '/thumb?'))).statusCode).toBe(403);
    expect((await get(url.replace('/main?', '/source?'))).statusCode).toBe(403);
    expect((await get(url.split('?')[0]!)).statusCode).toBe(403);

    // Correctly signed, but there is no such file (or variant).
    const signer = new MediaSigner(mediaSigningSecret(testEnv()));
    const nowMs = clock.now().getTime();
    expect((await get(signer.urlFor(randomUUID(), 'main', nowMs))).statusCode).toBe(404);
    const id = url.split('/')[2]!;
    expect((await get(signer.urlFor(id, 'poster', nowMs))).statusCode).toBe(404);

    clock.advance(7 * 60 * 60 * 1000);
    const expired = await get(url);
    expect(expired.statusCode).toBe(403);
    expect(expired.json()).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('obscured image stages', () => {
  const signer = new MediaSigner(mediaSigningSecret(testEnv()));
  const stage = (id: string, variant: Parameters<MediaSigner['urlFor']>[1]) =>
    get(signer.urlFor(id, variant, clock.now().getTime()));
  const redSpread = async (body: Buffer) => (await sharp(body).stats()).channels[0]!.stdev;

  it('renders a stage on first use and keeps it', async () => {
    const dto = await uploaded(anna, fixtures.photo);
    await processed(dto.id);
    const main = await stage(dto.id, 'main');

    const pixelated = await stage(dto.id, 'pixelate-4-0');
    expect(pixelated.statusCode).toBe(200);
    expect(pixelated.headers['content-type']).toBe('image/webp');
    // Six blocks across, as large as the image.
    expect(await sharp(pixelated.rawPayload).metadata()).toMatchObject({ width: 320, height: 240 });
    expect(await redSpread(pixelated.rawPayload)).toBeLessThan(
      (await redSpread(main.rawPayload)) / 4,
    );

    const blurred = await stage(dto.id, 'blur-4-0');
    expect(blurred.statusCode).toBe(200);
    expect((await sharp(blurred.rawPayload).metadata()).width).toBe(320);
    expect(await redSpread(blurred.rawPayload)).toBeLessThan(
      (await redSpread(main.rawPayload)) / 4,
    );
    // Later stages show more.
    const later = await stage(dto.id, 'blur-4-3');
    expect(await redSpread(later.rawPayload)).toBeGreaterThan(await redSpread(blurred.rawPayload));

    expect(await filesOf(dto.id)).toEqual(
      expect.arrayContaining(['blur-4-0.webp', 'blur-4-3.webp', 'pixelate-4-0.webp']),
    );
    // Not rendered again: the same file answers.
    expect((await stage(dto.id, 'blur-4-0')).headers.etag).toBe(blurred.headers.etag);
  });

  it('opens only the stage a link names, and only for images', async () => {
    const dto = await uploaded(anna, fixtures.photo);
    const sound = await uploaded(anna, fixtures.wav);
    await processed(sound.id);
    const url = signer.urlFor(dto.id, 'blur-4-0', clock.now().getTime());
    expect((await get(url)).statusCode).toBe(200);
    expect((await get(url.replace('/blur-4-0?', '/blur-4-3?'))).statusCode).toBe(403);
    expect((await get(url.replace('/blur-4-0?', '/main?'))).statusCode).toBe(403);
    expect((await get(url.replace('/blur-4-0?', '/blur-9-0?'))).statusCode).toBe(403);
    // Signed, but there is no such stage, or nothing to obscure.
    expect((await stage(dto.id, 'blur-4-4')).statusCode).toBe(404);
    expect((await stage(sound.id, 'blur-4-0')).statusCode).toBe(404);
    expect((await stage(randomUUID(), 'pixelate-2-1')).statusCode).toBe(404);
  });
});

describe('in quizzes', () => {
  it('lists the files of a quiz for its authors only', async () => {
    const dto = await uploaded(anna, fixtures.png);
    await processed(dto.id);
    const quiz = await createQuiz(anna);
    const questionId = firstQuestion((await storedQuiz(quiz.id)).doc).id;
    expect(await edit(anna, quiz.id, [setImage(questionId, dto.id)])).toHaveLength(1);

    const list = await get(`/api/quizzes/${quiz.id}/media`, { cookie: anna.cookie });
    expect(list.statusCode).toBe(200);
    const files = list.json<QuizMediaResponse>().media;
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ id: dto.id, status: 'ready' });
    expect(files[0]!.urls.main).toMatch(/^\/m\//);

    expect((await get(`/api/quizzes/${quiz.id}/media`, { cookie: ben.cookie })).statusCode).toBe(
      403,
    );
    expect(
      (await get(`/api/quizzes/${randomUUID()}/media`, { cookie: anna.cookie })).statusCode,
    ).toBe(404);
  });

  it('previews the stages of an image for its authors', async () => {
    const image = await uploaded(anna, fixtures.photo);
    const sound = await uploaded(anna, fixtures.wav);
    const unused = await uploaded(anna, fixtures.png);
    await processed(sound.id);
    const quiz = await createQuiz(anna);
    const doc = (await storedQuiz(quiz.id)).doc;
    firstQuestion(doc).prompt.image = { mediaId: image.id, reveal: 'pixelate', steps: 3 };
    firstQuestion(doc).prompt.clip = { kind: 'audio', mediaId: sound.id };
    await storeDoc(database, quiz.id, doc);
    const preview = (user: TestUser, mediaId: string, query = 'mode=pixelate&steps=3') =>
      app.inject({
        method: 'GET',
        url: `/api/quizzes/${quiz.id}/media/${mediaId}/reveal?${query}`,
        headers: { cookie: user.cookie },
      });

    const res = await preview(anna, image.id);
    expect(res.statusCode, res.body).toBe(200);
    const { stages } = res.json<RevealPreviewResponse>();
    expect(stages).toHaveLength(3);
    stages.forEach((url, index) =>
      expect(url).toMatch(new RegExp(`^/m/${image.id}/pixelate-3-${index}\\?e=\\d+&s=[\\w-]+$`)),
    );
    expect((await get(stages[2]!)).statusCode).toBe(200);
    // Settings that are not saved yet: the editor previews them while choosing.
    const blur = await preview(anna, image.id, 'mode=blur&steps=5');
    expect(blur.json<RevealPreviewResponse>().stages).toHaveLength(5);

    expect((await preview(ben, image.id)).statusCode).toBe(403);
    expect((await preview(anna, unused.id)).statusCode).toBe(404);
    expect((await preview(anna, sound.id)).statusCode).toBe(404);
    expect((await preview(anna, image.id, 'mode=none&steps=3')).statusCode).toBe(400);
    expect((await preview(anna, image.id, 'mode=blur&steps=7')).statusCode).toBe(400);
  });

  it("lets edits use only files of the quiz's authors", async () => {
    const bens = await uploaded(ben, fixtures.png);
    await processed(bens.id);
    const quiz = await createQuiz(anna);
    const questionId = firstQuestion((await storedQuiz(quiz.id)).doc).id;

    // Ben's file (e.g. its ID seen in a game) cannot be put into Anna's quiz ...
    expect(await edit(anna, quiz.id, [setImage(questionId, bens.id)])).toEqual([]);
    expect(firstQuestion((await storedQuiz(quiz.id)).doc).prompt.image).toBeUndefined();

    // ... unless Ben is a co-author.
    await app.inject({
      method: 'PUT',
      url: `/api/quizzes/${quiz.id}/collaborators/${ben.id}`,
      headers: { cookie: anna.cookie },
    });
    expect(await edit(anna, quiz.id, [setImage(questionId, bens.id)])).toHaveLength(1);

    // A file the quiz uses already may be used again, whoever uploaded it.
    await app.inject({
      method: 'DELETE',
      url: `/api/quizzes/${quiz.id}/collaborators/${ben.id}`,
      headers: { cookie: anna.cookie },
    });
    expect(await edit(anna, quiz.id, [setImage(questionId, bens.id, 'answer')])).toHaveLength(1);
    expect(firstQuestion((await storedQuiz(quiz.id)).doc).answer.image?.mediaId).toBe(bens.id);

    // IDs that are no uploads at all are refused as well.
    expect(await edit(anna, quiz.id, [setImage(questionId, 'not-a-file')])).toEqual([]);
  });

  it('becomes playable once its files are processed', async () => {
    const quiz = await createQuiz(anna);
    const questionId = firstQuestion((await storedQuiz(quiz.id)).doc).id;
    const id = await interruptedUpload(anna, fixtures.png);

    expect(await edit(anna, quiz.id, [setImage(questionId, id)])).toHaveLength(1);
    // The only content is an image that is not processed yet.
    expect((await storedQuiz(quiz.id)).playable).toBe(false);

    await restart();
    await processed(id);
    expect((await storedQuiz(quiz.id)).playable).toBe(true);
  });
});

describe('in games', () => {
  it('needs every file processed before a lobby opens', async () => {
    const quiz = await createQuiz(anna);
    const doc = smallQuiz();
    firstQuestion(doc).prompt.image = { mediaId: randomUUID(), reveal: 'none', steps: 4 };
    await storeDoc(database, quiz.id, doc);
    const res = await app.inject({
      method: 'POST',
      url: '/api/games',
      headers: { cookie: anna.cookie },
      payload: { quizId: quiz.id },
    });
    expect(res.json()).toMatchObject({ code: 'NOT_PLAYABLE' });
  });

  it('sends players signed links, and the engine knows clip durations', async () => {
    const image = await uploaded(anna, fixtures.png);
    const sound = await uploaded(anna, fixtures.wav);
    await processed(sound.id);
    const quiz = await createQuiz(anna);
    const doc = smallQuiz();
    firstQuestion(doc).prompt.image = { mediaId: image.id, reveal: 'none', steps: 4 };
    firstQuestion(doc).prompt.clip = { kind: 'audio', mediaId: sound.id };
    await storeDoc(database, quiz.id, doc);
    const game = await openLobby(app, anna, quiz.id);

    const host = new GameClient(anna, await sockets.connect(anna));
    await host.joined(game.code);
    const players: GameClient[] = [];
    for (const user of [ben, carl]) {
      const player = new GameClient(user, await sockets.connect(user));
      await player.joined(game.code);
      players.push(player);
    }
    await host.until((view) => view.players.length === 2);
    await host.ok({ type: 'startGame' });
    await host.ok({ type: 'openTile', questionId: 't1' });

    const view = (await players[0]!.until((v) => v.question !== null)) as PlayerView;
    const prompt = view.question!.prompt;
    expect(prompt.image?.url).toMatch(new RegExp(`^/m/${image.id}/main\\?e=\\d+&s=[\\w-]+$`));
    expect((await get(prompt.image!.url)).statusCode).toBe(200);
    expect(prompt.clip).toMatchObject({ kind: 'audio', startMs: 0 });
    expect(prompt.clip?.endMs).toBeGreaterThan(900);
    // The same link in every view: browsers do not load the image twice.
    expect((players[1]!.view as PlayerView).question?.prompt.image?.url).toBe(prompt.image?.url);
  });

  it('uncovers an image stage by stage, rendered while the lobby fills', async () => {
    const image = await uploaded(anna, fixtures.photo);
    await processed(image.id);
    const quiz = await createQuiz(anna);
    const doc = smallQuiz();
    firstQuestion(doc).prompt.image = { mediaId: image.id, reveal: 'blur', steps: 2 };
    await storeDoc(database, quiz.id, doc);
    const game = await openLobby(app, anna, quiz.id);

    const host = new GameClient(anna, await sockets.connect(anna));
    await host.joined(game.code);
    await app.media.idle();
    expect(await filesOf(image.id)).toEqual(
      expect.arrayContaining(['blur-2-0.webp', 'blur-2-1.webp']),
    );
    const players: GameClient[] = [];
    for (const user of [ben, carl]) {
      const player = new GameClient(user, await sockets.connect(user));
      await player.joined(game.code);
      players.push(player);
    }
    await host.until((view) => view.players.length === 2);
    await host.ok({ type: 'startGame' });
    await host.ok({ type: 'openTile', questionId: 't1' });

    const shown = async (step: number) =>
      ((await players[0]!.until((v) => v.question?.prompt.image?.step === step)) as PlayerView)
        .question!.prompt.image!;
    const first = await shown(0);
    expect(first).toMatchObject({ reveal: 'blur', steps: 2, final: false, fullUrl: null });
    expect(first.url).toMatch(new RegExp(`^/m/${image.id}/blur-2-0\\?`));
    expect((await get(first.url)).statusCode).toBe(200);
    // The host sees the whole picture all along.
    const hostImage = (await host.until((v) => v.question !== null)).question!.prompt.image!;
    expect(hostImage.fullUrl).toMatch(new RegExp(`^/m/${image.id}/main\\?`));

    expect(await players[0]!.cmd({ type: 'setImageStep', step: 1 })).toMatchObject({
      ok: false,
      code: 'FORBIDDEN',
    });
    await host.ok({ type: 'setImageStep', step: 1 });
    expect((await shown(1)).url).toMatch(new RegExp(`/blur-2-1\\?`));
    await host.ok({ type: 'setImageStep', step: 2 });
    const last = await shown(2);
    expect(last).toMatchObject({ final: true });
    expect(last.url).toBe(hostImage.fullUrl);
  });
});
