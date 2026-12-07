import type { MediaDto, QuizClip, QuizImage, QuizOp } from '@quizzer/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SocketModule from '../realtime/socket';
import { jsonResponse, mockApi, renderRoute } from '../test-utils';
import { anna, ben, FakeSocket, joinAck, QUIZ_ID, quizDetail } from './testing';

const sockets = vi.hoisted(() => {
  const holder: { current: unknown } = { current: null };
  return holder;
});
vi.mock('../realtime/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof SocketModule>()),
  getSocket: () => sockets.current,
  connectSocket: () => sockets.current,
}));

/** Stands in for XMLHttpRequest (uploads); the tests play the server. */
class FakeXhr {
  static instances: FakeXhr[] = [];
  method = '';
  url = '';
  readonly headers: Record<string, string> = {};
  body: unknown = null;
  status = 0;
  responseText = '';
  readonly upload: { onprogress: ((event: Partial<ProgressEvent>) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeXhr.instances.push(this);
  }

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }

  send(body: unknown) {
    this.body = body;
  }

  abort() {
    this.onabort?.();
  }

  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total });
  }

  respond(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
}

const FIRST_QUESTION = 'id2';
const IMAGE_ID = '22222222-2222-4222-8222-222222222222';
const SOUND_ID = '33333333-3333-4333-8333-333333333333';
const VIDEO_ID = '44444444-4444-4444-8444-444444444444';

function file(overrides: Partial<MediaDto> = {}): MediaDto {
  return {
    id: IMAGE_ID,
    kind: 'image',
    status: 'processing',
    name: 'dino.png',
    durationMs: null,
    width: 640,
    height: 480,
    error: null,
    urls: { main: null, thumb: null, poster: null },
    ...overrides,
  };
}

const ready = (overrides: Partial<MediaDto> = {}) =>
  file({
    status: 'ready',
    urls: {
      main: `/m/${overrides.id ?? IMAGE_ID}/main?e=1&s=x`,
      thumb: `/m/${overrides.id ?? IMAGE_ID}/thumb?e=1&s=x`,
      poster: null,
    },
    ...overrides,
  });

let socket: FakeSocket;
let listed: MediaDto[];

beforeEach(() => {
  socket = new FakeSocket();
  sockets.current = socket;
  listed = [];
  FakeXhr.instances = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  mockApi({
    'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
    'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
    'GET /api/users': () => jsonResponse({ users: [anna, ben] }),
    [`GET /api/quizzes/${QUIZ_ID}/media`]: () => jsonResponse({ media: listed }),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function server(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

/** The editor with the first question selected; `media` goes onto its prompt. */
async function openEditor(media: { image?: QuizImage; clip?: QuizClip } = {}) {
  const quiz = quizDetail();
  Object.assign(quiz.doc.rounds[0]!.categories[0]!.questions[0]!.prompt, media);
  renderRoute(`/quizzes/${QUIZ_ID}/edit`);
  await waitFor(() => expect(socket.has('quiz:join')).toBe(true));
  const request = socket.take('quiz:join');
  await server(() => request.resolve(joinAck(quiz)));
  fireEvent.click(await screen.findByRole('button', { name: /^Geschichte für 200/ }));
}

async function nextOps(): Promise<QuizOp[]> {
  await waitFor(() => expect(socket.has('quiz:ops')).toBe(true), { timeout: 2000 });
  return (socket.take('quiz:ops').payload as { ops: QuizOp[] }).ops;
}

const promptMedia = () => screen.getByRole('group', { name: 'Medien – Frage' });

function pick(label: RegExp, chosen: File) {
  const input = within(promptMedia()).getByLabelText(label);
  fireEvent.change(input, { target: { files: [chosen] } });
}

describe('media in the editor', () => {
  it('uploads an image with progress, puts it into the question and shows it once ready', async () => {
    await openEditor();
    pick(/\+ Bild/, new File(['png'], 'dino.png', { type: 'image/png' }));

    const xhr = FakeXhr.instances[0]!;
    expect(xhr).toMatchObject({ method: 'POST', url: '/api/media' });
    expect(xhr.headers).toMatchObject({ 'Content-Type': 'image/png', 'x-file-name': 'dino.png' });
    await server(() => xhr.progress(30, 100));
    const bar = within(promptMedia()).getByRole('progressbar', { name: 'Fortschritt' });
    expect(bar.getAttribute('aria-valuenow')).toBe('30');
    expect(within(promptMedia()).getByText('dino.png wird hochgeladen …')).toBeTruthy();

    listed = [file()];
    await server(() => xhr.respond(201, { media: file() }));
    expect(await nextOps()).toEqual([
      {
        type: 'setQuestion',
        questionId: FIRST_QUESTION,
        prompt: { image: { mediaId: IMAGE_ID, reveal: 'none', steps: 4 } },
      },
    ]);
    expect(within(promptMedia()).getByRole('status').textContent).toBe('Wird verarbeitet …');
    // The tile shows that the question has an image.
    expect(screen.getByRole('button', { name: 'Geschichte für 200, mit Bild' })).toBeTruthy();

    // The list is polled while the file is processed.
    listed = [ready()];
    const image = await within(promptMedia()).findByRole(
      'img',
      { name: 'Bild zur Frage' },
      { timeout: 4000 },
    );
    expect(image.getAttribute('src')).toBe(`/m/${IMAGE_ID}/thumb?e=1&s=x`);
  });

  it('checks files before uploading and explains refusals', async () => {
    await openEditor();
    pick(/\+ Bild/, new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(FakeXhr.instances).toHaveLength(0);
    expect(within(promptMedia()).getByRole('alert').textContent).toContain('Bitte ein Bild wählen');
    fireEvent.click(within(promptMedia()).getByRole('button', { name: 'Ausblenden' }));
    expect(within(promptMedia()).queryByRole('alert')).toBeNull();

    pick(/\+ Audio oder Video/, new File(['wav'], 'ton.wav', { type: 'audio/wav' }));
    await server(() =>
      FakeXhr.instances[0]!.respond(413, {
        ok: false,
        code: 'MEDIA_QUOTA',
        message: 'storage full',
      }),
    );
    expect(within(promptMedia()).getByRole('alert').textContent).toContain(
      'Dein Speicherplatz ist voll.',
    );
    expect(socket.has('quiz:ops')).toBe(false);
  });

  it('removes an image', async () => {
    listed = [ready()];
    await openEditor({ image: { mediaId: IMAGE_ID, reveal: 'none', steps: 4 } });
    await within(promptMedia()).findByRole('img', { name: 'Bild zur Frage' });
    fireEvent.click(within(promptMedia()).getByRole('button', { name: 'Entfernen' }));
    expect(await nextOps()).toEqual([
      { type: 'setQuestion', questionId: FIRST_QUESTION, prompt: { image: null } },
    ]);
  });

  it('edits the range of a clip and keeps invalid positions as a draft', async () => {
    listed = [ready({ id: SOUND_ID, kind: 'audio', name: 'song.mp3', durationMs: 180_000 })];
    await openEditor({ clip: { kind: 'audio', mediaId: SOUND_ID } });
    await waitFor(() => expect(promptMedia().querySelector('audio')).not.toBeNull());
    expect(within(promptMedia()).getByText('song.mp3 · 3:00')).toBeTruthy();

    const start = within(promptMedia()).getByRole('textbox', { name: 'Start' });
    fireEvent.change(start, { target: { value: '1:05' } });
    const end = within(promptMedia()).getByRole('textbox', { name: 'Ende' });
    fireEvent.change(end, { target: { value: '0:30' } });
    expect(within(promptMedia()).getByText('Das Ende muss nach dem Start liegen.')).toBeTruthy();
    fireEvent.change(end, { target: { value: '1:20,5' } });

    // Edits of the same question in quick succession go out as one.
    expect(await nextOps()).toEqual([
      {
        type: 'setQuestion',
        questionId: FIRST_QUESTION,
        prompt: { clip: { kind: 'audio', mediaId: SOUND_ID, startMs: 65_000, endMs: 80_500 } },
      },
    ]);
  });

  it('plays only the sound of a video if asked to', async () => {
    listed = [ready({ id: VIDEO_ID, kind: 'video', name: 'clip.mp4', durationMs: 12_000 })];
    await openEditor({ clip: { kind: 'video', mediaId: VIDEO_ID, hideVideo: false } });
    const checkbox = await within(promptMedia()).findByRole('checkbox', {
      name: 'Nur den Ton abspielen (Bild verbergen)',
    });
    fireEvent.click(checkbox);
    expect(await nextOps()).toEqual([
      {
        type: 'setQuestion',
        questionId: FIRST_QUESTION,
        prompt: { clip: { kind: 'video', mediaId: VIDEO_ID, hideVideo: true } },
      },
    ]);
  });

  it('includes the files in the play check', async () => {
    listed = [file({ status: 'failed', error: 'PROCESSING_FAILED' })];
    await openEditor({ image: { mediaId: IMAGE_ID, reveal: 'none', steps: 4 } });
    expect(
      await within(promptMedia()).findByText(
        'Die Datei konnte nicht verarbeitet werden. Versuch eine andere.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Prüfung' }));
    expect(screen.getByText('Noch nicht spielbereit')).toBeTruthy();
    expect(screen.getByText(/Mediendatei konnte nicht verarbeitet werden/)).toBeTruthy();
  });
});
