import type { GameSummary, QuizSummary } from '@quizzer/shared';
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

  it('opens a lobby for a playable quiz and goes to the game', async () => {
    const fetchMock = mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [own, shared, foreign] }),
      'GET /api/games': () => jsonResponse({ games: [] }),
      'POST /api/games': () => jsonResponse({ game: openGame }, 201),
    });

    renderRoute('/');

    const mine = (await screen.findByRole('heading', { name: 'Meine Quizze' })).parentElement!;
    const ownItem = (await within(mine).findByRole('link', { name: 'Annas Filmabend' }))
      .parentElement!;
    // Only playable quizzes of the own list get a lobby.
    const sharedItem = within(mine).getByRole('link', { name: 'Bens Musikquiz' }).parentElement!;
    expect(within(sharedItem).queryByRole('button', { name: 'Lobby öffnen' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Lobby öffnen' })).toHaveLength(1);

    fireEvent.click(within(ownItem).getByRole('button', { name: 'Lobby öffnen' }));
    await waitFor(() => expect(socket.has('game:join')).toBe(true));
    expect(socket.take('game:join').payload).toEqual({ code: 'K7QM2X' });
    const post = fetchMock.mock.calls.find(
      ([url, init]) => url === '/api/games' && init?.method === 'POST',
    );
    expect(post?.[1]?.body).toBe(JSON.stringify({ quizId: 'q-own' }));
  });

  it('says so when the lobby cannot be opened', async () => {
    mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [own] }),
      'GET /api/games': () => jsonResponse({ games: [] }),
      'POST /api/games': () => jsonResponse({ ok: false, code: 'NOT_PLAYABLE' }, 409),
    });

    renderRoute('/');

    fireEvent.click(await screen.findByRole('button', { name: 'Lobby öffnen' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Die Lobby konnte nicht geöffnet werden.',
    );
  });

  it('lists the open games and joins by code', async () => {
    mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [] }),
      'GET /api/games': () =>
        jsonResponse({ games: [{ ...openGame, status: 'running', host: ben, players: 3 }] }),
    });

    renderRoute('/');

    const join = (await screen.findByRole('heading', { name: 'Spiel beitreten' })).parentElement!;
    const game = await within(join).findByRole('link', { name: /Annas Filmabend/ });
    expect(game.getAttribute('href')).toBe('/play/K7QM2X');
    expect(within(game).getByText('Läuft')).toBeTruthy();
    expect(within(game).getByText('Host Ben · 3 Spieler')).toBeTruthy();

    const input = within(join).getByLabelText('Beitrittscode');
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.click(within(join).getByRole('button', { name: 'Beitreten' }));
    expect(within(join).getByRole('alert').textContent).toBe(
      'Ein Code hat sechs Zeichen, zum Beispiel K7QM2X.',
    );
    expect(input.getAttribute('aria-invalid')).toBe('true');

    // Spaces, dashes and lower case are fine.
    fireEvent.change(input, { target: { value: ' p4r-ty9 ' } });
    expect(within(join).queryByRole('alert')).toBeNull();
    fireEvent.click(within(join).getByRole('button', { name: 'Beitreten' }));
    await waitFor(() => expect(socket.has('game:join')).toBe(true));
    expect(socket.take('game:join').payload).toEqual({ code: 'P4RTY9' });
  });
});

describe('dashboard stats', () => {
  const player = (rank: number, id: string, name: string, wins: number) => ({
    rank,
    user: { id, displayName: name, avatarUrl: null },
    games: 4,
    wins,
    points: 1000,
    best: 500,
  });

  it('shows the top five and the last evenings', async () => {
    const fetchMock = mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [] }),
      'GET /api/games': () => jsonResponse({ games: [] }),
      'GET /api/leaderboard': () =>
        jsonResponse({
          players: [
            player(1, 'u-carl', 'Carl', 3),
            player(2, anna.id, 'Anna', 1),
            player(3, 'u-dora', 'Dora', 1),
            player(3, ben.id, 'Ben', 1),
            player(5, 'u-emil', 'Emil', 0),
            player(6, 'u-frida', 'Frida', 0),
          ],
          quizmasters: [],
        }),
      'GET /api/history': () =>
        jsonResponse({
          games: [
            {
              id: 'g-1',
              quizTitle: 'Bens Musikquiz',
              host: ben,
              mode: 'solo',
              startedAt: null,
              endedAt: '2026-12-05T21:30:00Z',
              players: 4,
              winners: ['Carl'],
            },
          ],
          next: null,
        }),
    });

    renderRoute('/');

    const leaderboard = (await screen.findByRole('heading', { name: 'Leaderboard' }))
      .parentElement!;
    await waitFor(() => expect(within(leaderboard).getAllByRole('listitem')).toHaveLength(5));
    expect(
      within(leaderboard)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1CCarl3 Siege', '2AAnna1 Sieg', '3DDora1 Sieg', '3BBen1 Sieg', '5EEmil0 Siege']);
    expect(
      within(leaderboard).getByRole('link', { name: 'Ganzes Leaderboard →' }).getAttribute('href'),
    ).toBe('/leaderboard');

    const history = screen.getByRole('heading', { name: 'Letzte Abende' }).parentElement!;
    const evening = await within(history).findByRole('link', {
      name: 'Bens Musikquiz, Samstag, 5. Dezember 2026',
    });
    expect(evening.getAttribute('href')).toBe('/history/g-1');
    expect(within(history).getByRole('link', { name: 'Alle Abende →' }).getAttribute('href')).toBe(
      '/history',
    );
    expect(fetchMock.mock.calls.map(([url]) => String(url as string))).toContain(
      '/api/history?limit=3',
    );
  });

  it('says what will show up after the first evening', async () => {
    mockApi({
      'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
      'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
      'GET /api/quizzes': () => jsonResponse({ quizzes: [] }),
      'GET /api/games': () => jsonResponse({ games: [] }),
      'GET /api/leaderboard': () => jsonResponse({ players: [], quizmasters: [] }),
      'GET /api/history': () => jsonResponse({ games: [], next: null }),
    });

    renderRoute('/');

    expect(
      await screen.findByText('Nach dem ersten gewerteten Abend steht hier, wer vorne liegt.'),
    ).toBeTruthy();
    expect(
      await screen.findByText('Noch kein gewerteter Abend. Nach dem ersten Spiel steht er hier.'),
    ).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Ganzes Leaderboard →' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Alle Abende →' })).toBeNull();
  });
});

const openGame: GameSummary = {
  id: '22222222-2222-4222-8222-222222222222',
  code: 'K7QM2X',
  quizTitle: 'Annas Filmabend',
  status: 'lobby',
  host: anna,
  players: 0,
  createdAt: new Date(0).toISOString(),
};
