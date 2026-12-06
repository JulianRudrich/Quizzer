import type { QuizSummary } from '@quizzer/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anna, ben, FakeSocket, QUIZ_ID } from '../editor/testing';
import type * as SocketModule from '../realtime/socket';
import { jsonResponse, mockApi, renderRoute } from '../test-utils';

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

function summary(overrides: Partial<QuizSummary>): QuizSummary {
  return {
    id: QUIZ_ID,
    title: 'Quiz',
    description: '',
    owner: anna,
    collaborators: [],
    playable: false,
    updatedAt: new Date(0).toISOString(),
    access: 'owner',
    ...overrides,
  };
}

const own = summary({ id: 'q-own', title: 'Annas Filmabend', playable: true });
const shared = summary({
  id: 'q-shared',
  title: 'Bens Musikquiz',
  owner: ben,
  collaborators: [anna],
  access: 'editor',
  description: 'Nur Hits',
});
const foreign = summary({ id: 'q-foreign', title: 'Bens Geheimquiz', owner: ben, access: 'none' });

let socket: FakeSocket;

beforeEach(() => {
  socket = new FakeSocket();
  sockets.current = socket;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('dashboard', () => {
  it('lists the own quizzes as links and the others without content', async () => {
    mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [own, shared, foreign] }),
    });

    renderRoute('/');

    const mine = (await screen.findByRole('heading', { name: 'Meine Quizze' })).parentElement!;
    const ownLink = await within(mine).findByRole('link', { name: 'Annas Filmabend' });
    expect(ownLink.getAttribute('href')).toBe('/quizzes/q-own/edit');
    expect(within(mine).getByText('Spielbereit')).toBeTruthy();
    const sharedItem = within(mine).getByRole('link', { name: 'Bens Musikquiz' }).parentElement!;
    expect(within(sharedItem).getByText('Co-Autor')).toBeTruthy();
    expect(within(sharedItem).getByText('von Ben')).toBeTruthy();
    expect(within(sharedItem).getByText('Nur Hits')).toBeTruthy();

    const others = screen.getByRole('heading', { name: 'Quizze der anderen' }).parentElement!;
    expect(within(others).getByText('Bens Geheimquiz')).toBeTruthy();
    expect(within(others).queryByRole('link')).toBeNull();
  });

  it('creates a quiz and opens it in the editor', async () => {
    const fetchMock = mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [] }),
      'POST /api/quizzes': () => jsonResponse({ quiz: summary({ title: 'Neu' }) }, 201),
    });

    renderRoute('/');

    expect(await screen.findByText('Du hast noch kein Quiz. Leg gleich eins an!')).toBeTruthy();
    const create = screen.getByRole('button', { name: 'Neues Quiz' });
    expect(create.hasAttribute('disabled')).toBe(true);

    fireEvent.change(screen.getByLabelText('Titel des neuen Quiz'), {
      target: { value: '  Neu ' },
    });
    fireEvent.click(create);

    await waitFor(() => expect(socket.has('quiz:join')).toBe(true));
    expect(socket.take('quiz:join').payload).toMatchObject({ quizId: QUIZ_ID });
    expect(screen.getByText('Quiz wird geladen …')).toBeTruthy();
    const post = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/quizzes' && init?.method === 'POST',
    );
    expect(post?.[1]?.body).toBe(JSON.stringify({ title: 'Neu' }));
  });
});
