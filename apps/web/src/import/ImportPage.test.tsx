import type { MediaDto, QuizDoc, QuizSummary } from '@quizzer/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anna, FakeSocket, QUIZ_ID } from '../editor/testing';
import type * as SocketModule from '../realtime/socket';
import { FakeXhr, jsonResponse, mockApi, renderRoute } from '../test-utils';

const sockets = vi.hoisted(() => {
  const holder: { current: unknown } = { current: null };
  return holder;
});
vi.mock('../realtime/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof SocketModule>()),
  getSocket: () => sockets.current,
  connectSocket: () => sockets.current,
}));

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ==';
const MP3 = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAAD';
const IMAGE_ID = '22222222-2222-4222-8222-222222222222';
const SOUND_ID = '33333333-3333-4333-8333-333333333333';

/** A file as the export snippet writes it: board 1 with an image, an MP3 and a lost MP3. */
const EXPORT = {
  format: 'dinopardy-export',
  version: 1,
  exportedAt: '2026-12-01T20:00:00.000Z',
  data: {
    boards: [
      {
        cats: ['Dinos', 'Musik', 'Filme', 'Sport', 'Essen', 'Natur'],
        q: { '0-200': 'Wer brüllt hier?', '1-300': 'Welches Lied ist das?', '1-400': 'Und das?' },
        a: { '0-200': 'T-Rex' },
        aud: { '1-300': { name: 'jurassic.mp3', size: 21 }, '1-400': { name: 'weg.mp3' } },
      },
    ],
  },
  images: { boards: [{ '0-200': JPEG }] },
  audio: { '0:1-300': MP3 },
};

function exportFile(content: unknown = EXPORT, name = 'dinopardy-export.json'): File {
  return new File([JSON.stringify(content)], name, { type: 'application/json' });
}

function stored(id: string, kind: MediaDto['kind'], name: string): MediaDto {
  return {
    id,
    kind,
    status: 'processing',
    name,
    durationMs: null,
    width: null,
    height: null,
    error: null,
    urls: { main: null, thumb: null, poster: null },
  };
}

const created: QuizSummary = {
  id: QUIZ_ID,
  title: 'Mein altes Quiz',
  description: '',
  owner: anna,
  collaborators: [],
  playable: false,
  updatedAt: new Date(0).toISOString(),
  access: 'owner',
};

let fetchMock: ReturnType<typeof mockApi>;

beforeEach(() => {
  sockets.current = new FakeSocket();
  FakeXhr.instances = [];
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  fetchMock = mockApi({
    'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
    'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
    'POST /api/quizzes': () => jsonResponse({ quiz: created }, 201),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function openImport() {
  renderRoute('/import');
  await screen.findByRole('heading', { name: 'Altes Dinopardy importieren', level: 1 });
}

async function choose(file: File) {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  fireEvent.change(input, { target: { files: [file] } });
}

/** The answer to the oldest open upload. */
async function respond(status: number, body: unknown) {
  await waitFor(() => expect(FakeXhr.instances.some((xhr) => xhr.status === 0)).toBe(true));
  const xhr = FakeXhr.instances.find((request) => request.status === 0)!;
  await act(async () => {
    xhr.respond(status, body);
    await Promise.resolve();
  });
  return xhr;
}

function createdDoc(): { title: string; doc: QuizDoc } {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(call).toBeDefined();
  // The API client sends JSON as a string.
  return JSON.parse(call![1]!.body as string) as { title: string; doc: QuizDoc };
}

describe('importing the old Dinopardy', () => {
  it('explains the export and copies the script', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await openImport();

    expect(
      screen.getByText('Öffne das alte Dinopardy in dem Browser, in dem du das Quiz gebaut hast.'),
    ).toBeTruthy();
    expect(screen.getByText('allow pasting')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skript kopieren' }));
    await screen.findByRole('button', { name: 'Kopiert ✓' });
    const script = (writeText.mock.calls[0] as unknown as [string])[0];
    expect(script).toContain("format: 'dinopardy-export'");
    expect(script).toContain("indexedDB.open('quiz-board')");
  });

  it('shows the script to copy by hand when the clipboard is not available', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined });
    await openImport();
    fireEvent.click(screen.getByRole('button', { name: 'Skript kopieren' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Kopieren ging nicht/);
    const details = document.querySelector('details')!;
    expect(details.open).toBe(true);
    expect(details.textContent).toContain('dinopardy-export.json');
  });

  it('refuses files that are not an export or hold no quiz', async () => {
    await openImport();
    await choose(new File(['{ kaputt'], 'notizen.json'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/lässt sich nicht lesen/);
    await choose(exportFile({ hello: 'world' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/keine Export-Datei/),
    );
    await choose(exportFile({ ...EXPORT, data: null, images: null, audio: {} }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/kein Quiz/));
    expect(screen.queryByRole('button', { name: 'Quiz anlegen' })).toBeNull();
  });

  it('previews the quiz, uploads its files and opens it in the editor', async () => {
    await openImport();
    await choose(exportFile());

    const title = await screen.findByLabelText('Titel des Quiz');
    expect((title as HTMLInputElement).value).toBe('Dinopardy');
    expect(screen.getByText('dinopardy-export.json')).toBeTruthy();
    for (const stat of ['1 Runde', '3 Fragen', '1 Antwort', '1 Bild', '1 MP3']) {
      expect(screen.getByText(stat)).toBeTruthy();
    }
    const board = screen.getByRole('table', { name: 'Runde 1 · 200–500 Punkte' });
    expect(
      within(board)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Dinos', 'Musik', 'Filme', 'Sport', 'Essen', 'Natur']);
    expect(within(board).getAllByRole('cell')[0]!.textContent).toBe('200: Frage, Bild');
    expect(screen.getByText(/Die MP3 fehlt in der Datei/).closest('li')!.textContent).toMatch(
      /^Runde 1 · Musik · 400/,
    );

    fireEvent.change(title, { target: { value: 'Mein altes Quiz' } });
    fireEvent.click(screen.getByRole('button', { name: 'Quiz anlegen' }));

    await screen.findByText(/hochgeladen … 1 von 2/);
    const image = await respond(201, { media: stored(IMAGE_ID, 'image', 'Dinos 200.jpg') });
    expect(image.url).toBe('/api/media');
    const upload = image.body as File;
    expect([upload.name, upload.type, upload.size]).toEqual(['Dinos 200.jpg', 'image/jpeg', 16]);
    await screen.findByText(/hochgeladen … 2 von 2/);
    const sound = await respond(201, { media: stored(SOUND_ID, 'audio', 'jurassic.mp3') });
    expect((sound.body as File).name).toBe('jurassic.mp3');

    await screen.findByText('Quiz wird geladen …');
    const { title: sentTitle, doc } = createdDoc();
    expect(sentTitle).toBe('Mein altes Quiz');
    const [first, second] = doc.rounds[0]!.categories.map((c) => c.questions);
    expect(first![0]!.prompt).toEqual({
      text: 'Wer brüllt hier?',
      image: { mediaId: IMAGE_ID, reveal: 'none', steps: 4 },
    });
    expect(first![0]!.answer).toEqual({ text: 'T-Rex' });
    expect(second![1]!.prompt).toEqual({
      text: 'Welches Lied ist das?',
      clip: { kind: 'audio', mediaId: SOUND_ID },
    });
    expect(second![2]!.prompt).toEqual({ text: 'Und das?' });
  });

  it('uploads failed files again, or creates the quiz without them', async () => {
    await openImport();
    await choose(exportFile());
    fireEvent.click(await screen.findByRole('button', { name: 'Quiz anlegen' }));
    await respond(413, { ok: false, code: 'MEDIA_QUOTA', message: 'full' });
    await respond(201, { media: stored(SOUND_ID, 'audio', 'jurassic.mp3') });

    const failures = await screen.findByRole('alert');
    expect(failures.textContent).toMatch(/Eine Datei ließ sich nicht hochladen/);
    expect(failures.textContent).toMatch(/Dinos 200\.jpg Dein Speicherplatz ist voll\./);

    // Only the failed file goes again.
    fireEvent.click(within(failures).getByRole('button', { name: 'Noch einmal versuchen' }));
    const again = await respond(413, { ok: false, code: 'MEDIA_QUOTA', message: 'full' });
    expect((again.body as File).name).toBe('Dinos 200.jpg');
    expect(FakeXhr.instances).toHaveLength(3);

    fireEvent.click(await screen.findByRole('button', { name: 'Ohne sie anlegen' }));
    await screen.findByText('Quiz wird geladen …');
    const { doc } = createdDoc();
    const prompts = doc.rounds[0]!.categories.map((c) => c.questions[0]!.prompt);
    expect(prompts[0]).toEqual({ text: 'Wer brüllt hier?' });
  });

  it('stops the upload when cancelled', async () => {
    await openImport();
    await choose(exportFile());
    fireEvent.click(await screen.findByRole('button', { name: 'Quiz anlegen' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Abbrechen' }));
    await screen.findByRole('button', { name: 'Quiz anlegen' });
    expect(FakeXhr.instances).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('is linked from the dashboard', async () => {
    fetchMock = mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [] }),
      'GET /api/games': () => jsonResponse({ games: [] }),
    });
    renderRoute('/');
    const link = await screen.findByRole('link', { name: 'Altes Dinopardy importieren →' });
    expect(link.getAttribute('href')).toBe('/import');
  });
});
