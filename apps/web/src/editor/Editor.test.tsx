import type { Ack, QuizOp } from '@quizzer/shared';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SocketModule from '../realtime/socket';
import { jsonResponse, mockApi, renderRoute } from '../test-utils';
import { anna, ben, FakeSocket, joinAck, QUIZ_ID, quizDetail } from './testing';

// The page talks to a FakeSocket instead of the server.
const sockets = vi.hoisted(() => {
  const holder: { current: unknown } = { current: null };
  return holder;
});
vi.mock('../realtime/socket', async (importOriginal) => ({
  ...(await importOriginal<typeof SocketModule>()),
  getSocket: () => sockets.current,
  connectSocket: () => sockets.current,
}));

// IDs of the test quiz (see quizDetail): round 1 is id0, its first category id1 with the
// questions id2…id5; the second category is id6.
const FIRST_QUESTION = 'id2';
const SECOND_CATEGORY = 'id6';

let socket: FakeSocket;
let fetchMock: ReturnType<typeof mockApi>;

beforeEach(() => {
  socket = new FakeSocket();
  sockets.current = socket;
  fetchMock = mockApi({
    'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
    'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
    'GET /api/users': () => jsonResponse({ users: [anna, ben] }),
    [`PUT /api/quizzes/${QUIZ_ID}/collaborators/${ben.id}`]: () =>
      jsonResponse({ collaborators: [ben] }),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Something the server does; React has rendered the result when this returns. */
async function server(action: () => void) {
  await act(async () => {
    action();
    await Promise.resolve();
  });
}

async function openEditor(join = joinAck()) {
  renderRoute(`/quizzes/${QUIZ_ID}/edit`);
  await waitFor(() => expect(socket.has('quiz:join')).toBe(true));
  const request = socket.take('quiz:join');
  expect(request.payload).toMatchObject({ quizId: QUIZ_ID });
  await server(() => request.resolve(join));
  await screen.findByRole('group', { name: 'Spielbrett' });
}

interface SentBatch {
  clientId: string;
  batchId: number;
  ops: QuizOp[];
  resolve: (ack: Ack<unknown>) => void;
}

/** The next batch the editor sends (typing goes out after the throttle). */
async function nextBatch(): Promise<SentBatch> {
  await waitFor(() => expect(socket.has('quiz:ops')).toBe(true), { timeout: 2000 });
  const request = socket.take('quiz:ops');
  return { ...(request.payload as Omit<SentBatch, 'resolve'>), resolve: request.resolve };
}

const tile = (name: string) => screen.getByRole('button', { name });
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });

describe('quiz editor', () => {
  it('edits a question and shows it saved once the server applied it', async () => {
    await openEditor();
    expect(field('Titel des Quiz').value).toBe('Testquiz');

    fireEvent.click(tile('Geschichte für 200'));
    expect(screen.getByRole('heading', { name: 'Runde 1 · Geschichte · 200' })).toBeTruthy();
    expect(socket.emitted).toContainEqual({
      event: 'quiz:focus',
      payload: { quizId: QUIZ_ID, focus: { kind: 'question', id: FIRST_QUESTION } },
    });

    fireEvent.change(field('Frage'), { target: { value: 'Wer war Gutenberg?' } });
    expect(tile('Geschichte für 200').textContent).toContain('Wer war Gutenberg?');
    expect(screen.getByRole('status').textContent).toBe('Speichert …');

    const batch = await nextBatch();
    expect(batch.ops).toEqual([
      { type: 'setQuestion', questionId: FIRST_QUESTION, prompt: { text: 'Wer war Gutenberg?' } },
    ]);
    await server(() => {
      socket.receive('quiz:ops', {
        quizId: QUIZ_ID,
        version: 1,
        ops: batch.ops,
        clientId: batch.clientId,
        batchId: batch.batchId,
        by: anna.id,
      });
      batch.resolve({ ok: true, data: { version: 1, duplicate: false } });
    });
    expect(screen.getByRole('status').textContent).toBe('Gespeichert');
  });

  it('shows who else is here, what they work on and what they change', async () => {
    await openEditor(
      joinAck(quizDetail(), 0, [
        { user: anna, focus: null },
        { user: ben, focus: { kind: 'question', id: FIRST_QUESTION } },
      ]),
    );
    expect(screen.getByRole('list', { name: 'Gerade im Editor: Ben' })).toBeTruthy();
    expect(within(tile('Geschichte für 200')).getByText('B')).toBeTruthy();

    fireEvent.click(tile('Geschichte für 200'));
    expect(screen.getByText('Ben bearbeitet das gerade')).toBeTruthy();

    await server(() =>
      socket.receive('quiz:ops', {
        quizId: QUIZ_ID,
        version: 1,
        ops: [{ type: 'renameCategory', categoryId: SECOND_CATEGORY, name: 'Erdkunde' }],
        clientId: 'ben-tab-1',
        batchId: 1,
        by: ben.id,
      }),
    );
    expect(field('Name der Kategorie 2').value).toBe('Erdkunde');
    expect(tile('Erdkunde für 300')).toBeTruthy();

    await server(() =>
      socket.receive('quiz:presence', { quizId: QUIZ_ID, members: [{ user: anna, focus: null }] }),
    );
    expect(screen.queryByRole('list', { name: /Gerade im Editor/ })).toBeNull();
  });

  it('sends structural edits at once and asks before removing', async () => {
    await openEditor();

    fireEvent.click(screen.getByRole('button', { name: '+ Kategorie' }));
    const [added] = (await nextBatch()).ops;
    expect(added).toMatchObject({ type: 'addCategory', roundId: 'id0', index: 6 });
    expect(field('Name der Kategorie 7').value).toBe('');

    const remove = screen.getByRole('button', { name: 'Kategorie löschen: Geschichte' });
    fireEvent.click(remove);
    expect(socket.has('quiz:ops')).toBe(false);
    fireEvent.click(
      screen.getByRole('button', { name: /Kategorie löschen: Geschichte – Wirklich/ }),
    );
    expect((await nextBatch()).ops).toEqual([{ type: 'removeCategory', categoryId: 'id1' }]);
    expect(screen.queryByRole('button', { name: 'Geschichte für 200' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '+ Zeile' }));
    expect((await nextBatch()).ops[0]).toMatchObject({ type: 'addRow', points: 600 });
    expect(screen.getByRole('textbox', { name: 'Punkte der Zeile 5' })).toHaveProperty(
      'value',
      '600',
    );
  });

  it('adds a round and switches to it', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: '+ Runde' }));
    expect((await nextBatch()).ops[0]).toMatchObject({ type: 'addRound', index: 2 });
    expect(screen.getByRole('button', { name: 'Runde 3', pressed: true })).toBeTruthy();
    expect(field('Name der Runde').value).toBe('Runde 3');
    expect(tile('Kategorie 1 für 600')).toBeTruthy();
  });

  it('changes settings and keeps invalid numbers as a draft', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Einstellungen' }));

    const maxPlayers = field('Höchstens Spieler');
    fireEvent.change(maxPlayers, { target: { value: '' } });
    fireEvent.change(maxPlayers, { target: { value: '8' } });
    fireEvent.change(field('Falsch'), { target: { value: '-0,25' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Wer richtig antwortet' }));

    expect((await nextBatch()).ops).toEqual([
      { type: 'setSettings', patch: { maxPlayers: 8 } },
      { type: 'setSettings', patch: { scoring: { wrong: -0.25 } } },
      { type: 'setSettings', patch: { turnRule: 'correctPicks' } },
    ]);
    fireEvent.change(maxPlayers, { target: { value: '99' } });
    fireEvent.blur(maxPlayers);
    expect(maxPlayers.value).toBe('8');
  });

  it('lists what is missing and jumps to the question', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Prüfung' }));
    expect(screen.getByText('Noch nicht spielbereit')).toBeTruthy();
    expect(screen.getByText('Noch keine Frage hat einen Inhalt.')).toBeTruthy();

    // 48 empty questions, one line each (question and answer missing), the first 12 shown.
    expect(screen.getByText('… und 36 weitere')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Runde 1 · Wissenschaft · 500/ }));
    expect(screen.getByRole('heading', { name: 'Runde 1 · Wissenschaft · 500' })).toBeTruthy();
    expect(tile('Wissenschaft für 500').getAttribute('aria-pressed')).toBe('true');
  });

  it('lets the owner add co-authors', async () => {
    await openEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Autoren' }));
    const select = await screen.findByRole('combobox', { name: 'Person auswählen' });
    await waitFor(() => expect(within(select).getByRole('option', { name: 'Ben' })).toBeTruthy());

    fireEvent.change(select, { target: { value: ben.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            url === `/api/quizzes/${QUIZ_ID}/collaborators/${ben.id}` && init?.method === 'PUT',
        ),
      ).toBe(true),
    );
    await server(() =>
      socket.receive('quiz:collaborators', { quizId: QUIZ_ID, collaborators: [ben] }),
    );
    expect(screen.getByRole('button', { name: 'Entfernen: Ben' })).toBeTruthy();
  });

  it('closes when the quiz is deleted', async () => {
    await openEditor();
    await server(() => socket.receive('quiz:closed', { quizId: QUIZ_ID, reason: 'deleted' }));
    expect(screen.getByRole('alert').textContent).toBe('Dieses Quiz wurde gelöscht.');
    expect(screen.getByRole('link', { name: 'Zur Übersicht' }).getAttribute('href')).toBe('/');
  });

  it('treats a malformed address as not found', async () => {
    renderRoute('/quizzes/kein-quiz/edit');
    expect(await screen.findByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
    expect(socket.requests).toEqual([]);
  });
});
