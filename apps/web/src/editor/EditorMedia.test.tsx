import type {
  MediaDto,
  QuizClip,
  QuizImage,
  QuizOp,
  YoutubeInspectResponse,
} from '@quizzer/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeYouTube } from '../media/testing';
import { resetYouTubeApi, YOUTUBE_HOST } from '../media/youtube';
import type * as SocketModule from '../realtime/socket';
import { FakeXhr, jsonResponse, mockApi, renderRoute } from '../test-utils';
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
/** What the server says about YouTube videos (unknown for any other). */
let inspections: Record<string, YoutubeInspectResponse>;
let inspected: string[];

beforeEach(() => {
  socket = new FakeSocket();
  sockets.current = socket;
  listed = [];
  inspections = {};
  inspected = [];
  FakeXhr.instances = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  mockApi({
    'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
    'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
    'GET /api/users': () => jsonResponse({ users: [anna, ben] }),
    [`GET /api/quizzes/${QUIZ_ID}/media`]: () => jsonResponse({ media: listed }),
    'POST /api/media/youtube/inspect': (init) => {
      const { videoId } = JSON.parse(init?.body as string) as { videoId: string };
      inspected.push(videoId);
      return jsonResponse(inspections[videoId] ?? { status: 'unknown' });
    },
    [`GET /api/quizzes/${QUIZ_ID}/media/${IMAGE_ID}/reveal`]: (_init, url) => {
      const query = new URL(url, 'http://localhost').searchParams;
      const steps = Number(query.get('steps'));
      return jsonResponse({
        stages: Array.from(
          { length: steps },
          (_, stage) => `/m/${IMAGE_ID}/${query.get('mode')}-${steps}-${stage}?e=1&s=x`,
        ),
      });
    },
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

const button = (name: string, container: HTMLElement) =>
  within(container).getByRole('button', { name });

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

  it('uncovers the question image in stages if asked to, with a preview of them', async () => {
    listed = [ready()];
    await openEditor({ image: { mediaId: IMAGE_ID, reveal: 'none', steps: 4 } });
    const modes = await within(promptMedia()).findByRole('group', { name: 'Aufdecken' });
    expect(button('Sofort ganz', modes).getAttribute('aria-pressed')).toBe('true');
    expect(within(promptMedia()).queryByRole('group', { name: 'Stufen' })).toBeNull();

    fireEvent.click(button('Unscharf', modes));
    expect(await nextOps()).toEqual([
      {
        type: 'setQuestion',
        questionId: FIRST_QUESTION,
        prompt: { image: { mediaId: IMAGE_ID, reveal: 'blur', steps: 4 } },
      },
    ]);
    const preview = within(promptMedia()).getByRole('list', { name: 'Vorschau der Stufen' });
    await waitFor(() => expect(within(preview).getAllByRole('img')).toHaveLength(4));
    expect(within(preview).getByRole('img', { name: 'Stufe 1' }).getAttribute('src')).toBe(
      `/m/${IMAGE_ID}/blur-4-0?e=1&s=x`,
    );
    // The last entry is the whole image.
    expect(within(preview).getAllByRole('listitem')).toHaveLength(5);
    expect(within(preview).getByText('ganz')).toBeTruthy();

    const steps = within(promptMedia()).getByRole('group', { name: 'Stufen' });
    fireEvent.click(button('6', steps));
    expect(await nextOps()).toEqual([
      {
        type: 'setQuestion',
        questionId: FIRST_QUESTION,
        prompt: { image: { mediaId: IMAGE_ID, reveal: 'blur', steps: 6 } },
      },
    ]);
    await waitFor(() => expect(within(preview).getAllByRole('img')).toHaveLength(6));
    expect(within(promptMedia()).getByText(/nach Stufe 6 ist es ganz zu sehen/)).toBeTruthy();

    fireEvent.click(button('Verpixelt', modes));
    expect(await nextOps()).toEqual([
      {
        type: 'setQuestion',
        questionId: FIRST_QUESTION,
        prompt: { image: { mediaId: IMAGE_ID, reveal: 'pixelate', steps: 6 } },
      },
    ]);
    await waitFor(() =>
      expect(within(preview).getByRole('img', { name: 'Stufe 6' }).getAttribute('src')).toBe(
        `/m/${IMAGE_ID}/pixelate-6-5?e=1&s=x`,
      ),
    );
  });

  it('shows the answer image whole: it has no stages', async () => {
    listed = [ready()];
    const quizImage: QuizImage = { mediaId: IMAGE_ID, reveal: 'none', steps: 4 };
    const quiz = quizDetail();
    quiz.doc.rounds[0]!.categories[0]!.questions[0]!.answer.image = quizImage;
    renderRoute(`/quizzes/${QUIZ_ID}/edit`);
    await waitFor(() => expect(socket.has('quiz:join')).toBe(true));
    const request = socket.take('quiz:join');
    await server(() => request.resolve(joinAck(quiz)));
    fireEvent.click(await screen.findByRole('button', { name: /^Geschichte für 200/ }));
    const answerMedia = screen.getByRole('group', { name: 'Medien – Antwort' });
    await within(answerMedia).findByRole('img', { name: 'Bild zur Antwort' });
    expect(within(answerMedia).queryByRole('group', { name: 'Aufdecken' })).toBeNull();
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

describe('YouTube in the editor', () => {
  const VIDEO = 'abcdefghijk';
  const song: YoutubeInspectResponse = { status: 'ok', title: 'Ein Lied', author: 'Die Band' };
  let youtube: ReturnType<typeof fakeYouTube>;
  beforeEach(() => {
    youtube = fakeYouTube();
    window.YT = youtube.YT;
  });
  afterEach(() => {
    delete window.YT;
    resetYouTubeApi();
  });

  const linkField = () => within(promptMedia()).getByRole('textbox', { name: /YouTube-Video/ });
  const youtubeClip = (clip: Partial<Extract<QuizClip, { kind: 'youtube' }>> = {}) => ({
    type: 'setQuestion',
    questionId: FIRST_QUESTION,
    prompt: { clip: { kind: 'youtube', videoId: VIDEO, hideVideo: false, ...clip } },
  });

  it('adds a video from a pasted link once YouTube allows embedding it', async () => {
    inspections[VIDEO] = song;
    await openEditor();
    fireEvent.paste(linkField(), {
      clipboardData: { getData: () => `https://youtu.be/${VIDEO}?t=42` },
    });
    expect(await nextOps()).toEqual([youtubeClip({ startMs: 42_000 })]);
    // Asked once: the clip shows the answer it was added with.
    expect(within(promptMedia()).getByText('Ein Lied · Die Band')).toBeTruthy();
    expect(inspected).toEqual([VIDEO]);
    expect(within(promptMedia()).getByRole('link', { name: /Auf YouTube/ })).toHaveProperty(
      'href',
      `https://www.youtube.com/watch?v=${VIDEO}&t=42s`,
    );
    expect(within(promptMedia()).getByRole('textbox', { name: 'Start' })).toHaveProperty(
      'value',
      '0:42',
    );
    // YouTube's player is loaded only when asked for.
    expect(youtube.players).toHaveLength(0);
    expect(within(promptMedia()).queryByRole('textbox', { name: /YouTube-Video/ })).toBeNull();
  });

  it('explains links it cannot use', async () => {
    inspections[VIDEO] = { status: 'notEmbeddable' };
    await openEditor();
    fireEvent.change(linkField(), { target: { value: 'kein Link' } });
    fireEvent.keyDown(linkField(), { key: 'Enter' });
    expect(within(promptMedia()).getByRole('alert').textContent).toMatch(
      /^Das ist kein YouTube-Link\./,
    );

    fireEvent.change(linkField(), { target: { value: `youtube.com/watch?v=${VIDEO}` } });
    expect(within(promptMedia()).queryByRole('alert')).toBeNull();
    fireEvent.click(button('Hinzufügen', promptMedia()));
    expect((await within(promptMedia()).findByRole('alert')).textContent).toMatch(
      /^Dieses Video läuft nur auf YouTube/,
    );
    expect(socket.has('quiz:ops')).toBe(false);
    expect(linkField()).toHaveProperty('value', `youtube.com/watch?v=${VIDEO}`);
  });

  it('takes a link dropped onto the clip picker, even when YouTube cannot be asked', async () => {
    await openEditor();
    const picker = within(promptMedia()).getByText('+ Audio oder Video').closest('label')!;
    fireEvent.drop(picker, {
      dataTransfer: {
        files: [],
        types: ['text/uri-list'],
        getData: (type: string) =>
          type === 'text/uri-list' ? `# from the tab\nhttps://www.youtube.com/shorts/${VIDEO}` : '',
      },
    });
    expect(await nextOps()).toEqual([youtubeClip()]);
    expect(within(promptMedia()).getByText(/^YouTube ließ sich gerade nicht fragen/)).toBeTruthy();
  });

  it("previews the video with YouTube's player and takes positions from it", async () => {
    inspections[VIDEO] = song;
    await openEditor({
      clip: { kind: 'youtube', videoId: VIDEO, startMs: 12_000, hideVideo: false },
    });
    await within(promptMedia()).findByText('Ein Lied · Die Band');
    expect(
      within(promptMedia()).queryByRole('button', {
        name: 'Aktuelle Position als Ende übernehmen',
      }),
    ).toBeNull();

    fireEvent.click(button('Vorschau abspielen lädt den Player von YouTube', promptMedia()));
    await waitFor(() => expect(youtube.players).toHaveLength(1));
    const player = youtube.players[0]!;
    expect(player.options).toMatchObject({
      host: YOUTUBE_HOST,
      videoId: VIDEO,
      playerVars: { autoplay: 1, start: 12 },
    });
    expect(promptMedia().contains(player.iframe)).toBe(true);
    player.duration = 200;
    await server(() => player.ready());

    const start = within(promptMedia()).getByRole('textbox', { name: 'Start' });
    fireEvent.change(start, { target: { value: '3:30' } });
    expect(
      within(promptMedia()).getByText('Der Start liegt hinter dem Ende des Videos.'),
    ).toBeTruthy();
    fireEvent.blur(start);
    player.time = 75.25;
    fireEvent.click(button('Aktuelle Position als Ende übernehmen', promptMedia()));
    fireEvent.click(
      within(promptMedia()).getByRole('checkbox', {
        name: 'Nur den Ton abspielen (Bild verbergen)',
      }),
    );
    expect(await nextOps()).toEqual([
      youtubeClip({ startMs: 12_000, endMs: 75_250, hideVideo: true }),
    ]);

    // The range plays from its start and stops at its end.
    player.calls.length = 0;
    fireEvent.click(button('▶ Ausschnitt abspielen', promptMedia()));
    expect(player.calls).toEqual(['seek 12', 'play']);
    player.time = 75.4;
    await waitFor(() => expect(player.calls).toContain('pause'));
    expect(button('▶ Ausschnitt abspielen', promptMedia())).toBeTruthy();
  });
});
