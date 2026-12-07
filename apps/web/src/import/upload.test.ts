import type { LegacyAsset, MediaDto } from '@quizzer/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeXhr } from '../test-utils';
import { assetFile, type UploadProgress, uploadAssets } from './upload';

function asset(id: string, kind: LegacyAsset['kind'], dataUrl: string, bytes: number): LegacyAsset {
  return {
    id,
    kind,
    dataUrl,
    mime: dataUrl.slice(5, dataUrl.indexOf(';')),
    name: `${id}.bin`,
    bytes,
  };
}

const image = asset('image-1', 'image', 'data:image/jpeg;base64,AAECAwQF', 6);
const sound = asset('audio-2', 'audio', 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAAD', 21);

function stored(kind: MediaDto['kind']): MediaDto {
  return {
    id: `m-${kind}`,
    kind,
    status: 'processing',
    name: 'x',
    durationMs: null,
    width: null,
    height: null,
    error: null,
    urls: { main: null, thumb: null, poster: null },
  };
}

/** Answers the next upload once it has been sent. */
async function respond(index: number, status: number, body: unknown, progress?: number) {
  await vi.waitFor(() => expect(FakeXhr.instances[index]?.body).toBeTruthy());
  const xhr = FakeXhr.instances[index]!;
  if (progress !== undefined) xhr.progress(progress, 1);
  xhr.respond(status, body);
}

beforeEach(() => {
  FakeXhr.instances = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
});

afterEach(() => vi.unstubAllGlobals());

describe('assetFile', () => {
  it('decodes the data URL into a file with name and type', async () => {
    const file = assetFile(image);
    expect([file.name, file.type, file.size]).toEqual(['image-1.bin', 'image/jpeg', 6]);
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('uploadAssets', () => {
  it('uploads one file after the other and reports progress by size', async () => {
    const progress: UploadProgress[] = [];
    const run = uploadAssets([image, sound], {
      signal: new AbortController().signal,
      onProgress: (p) => progress.push(p),
    });
    await respond(0, 201, { media: stored('image') }, 0.5);
    await respond(1, 200, { media: stored('audio') });
    const result = await run;

    expect([...result.uploaded]).toEqual([
      ['image-1', stored('image')],
      ['audio-2', stored('audio')],
    ]);
    expect(result.failed).toEqual([]);
    expect(progress[0]).toEqual({ done: 0, total: 2, fraction: 0 });
    // Half of the 6 image bytes out of 27.
    expect(progress[1]).toEqual({ done: 0, total: 2, fraction: 3 / 27 });
    expect(progress.at(-2)).toEqual({ done: 1, total: 2, fraction: 6 / 27 });
    expect(progress.at(-1)).toEqual({ done: 2, total: 2, fraction: 1 });
  });

  it('goes on after a failure, and refuses a file that does not fit its place', async () => {
    const broken = asset('image-3', 'image', 'data:image/png;base64,***', 3);
    const run = uploadAssets([image, broken, sound], {
      signal: new AbortController().signal,
      onProgress: () => {},
    });
    // A picture where an image belongs, but the server saw a video.
    await respond(0, 201, { media: stored('video') });
    await respond(1, 0, null);
    const result = await run;
    expect(result.failed.map(({ asset: { id }, code }) => [id, code])).toEqual([
      ['image-1', 'MEDIA_TYPE'],
      ['image-3', 'MEDIA_INVALID'],
      ['audio-2', 'FAILED'],
    ]);
    // The broken data URL never left the browser.
    expect(FakeXhr.instances).toHaveLength(2);
  });

  it('stops when aborted', async () => {
    const controller = new AbortController();
    const run = uploadAssets([image, sound], { signal: controller.signal, onProgress: () => {} });
    await vi.waitFor(() => expect(FakeXhr.instances).toHaveLength(1));
    controller.abort();
    await expect(run).rejects.toThrow();
    expect(FakeXhr.instances).toHaveLength(1);
  });
});
