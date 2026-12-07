import type { HistoryEntry, HistoryGame, LeaderboardResponse, UserRef } from '@quizzer/shared';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { anna, ben } from '../editor/testing';
import { jsonResponse, mockApi, renderRoute } from '../test-utils';

const carl: UserRef = { id: 'u-carl', displayName: 'Carl', avatarUrl: null };
const GAME_ID = '33333333-3333-4333-8333-333333333333';

const signedIn = {
  'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
  'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
};

const board: LeaderboardResponse = {
  players: [
    { rank: 1, user: carl, games: 3, wins: 2, points: 4200, best: 1800 },
    { rank: 2, user: anna, games: 2, wins: 1, points: -50, best: 300 },
    { rank: 3, user: ben, games: 1, wins: 0, points: 0, best: 0 },
  ],
  quizmasters: [
    { rank: 1, user: ben, hosted: 2 },
    { rank: 2, user: anna, hosted: 1 },
  ],
};

function evening(id: string, endedAt: string, overrides: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id,
    quizTitle: 'Annas Filmabend',
    host: anna,
    mode: 'solo',
    startedAt: null,
    endedAt,
    players: 3,
    winners: ['Carl'],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const urls = (fetchMock: ReturnType<typeof mockApi>) =>
  fetchMock.mock.calls.map(([input]) => String(input as string));

describe('leaderboard', () => {
  it('puts the leader in the light and ranks everyone', async () => {
    mockApi({ ...signedIn, 'GET /api/leaderboard': () => jsonResponse(board) });

    renderRoute('/leaderboard');

    expect(await screen.findByRole('heading', { level: 1, name: 'Leaderboard' })).toBeTruthy();
    const leaders = await screen.findByRole('region', { name: 'Ganz vorne' });
    expect(within(leaders).getByText('Carl')).toBeTruthy();
    expect(within(leaders).getByText('2 Siege aus 3 Abenden')).toBeTruthy();

    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    // The name, and the line that replaces the columns on narrow screens.
    expect(rows.map((row) => within(row).getByRole('rowheader').textContent)).toEqual([
      'CCarl3 Abende · 4.200 Pkt.',
      'AAnna2 Abende · −50 Pkt.',
      'BBen1 Abend · 0 Pkt.',
    ]);
    expect(
      within(rows[0]!)
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['1', '2', '3', '4.200', '1.800']);
    expect(within(rows[1]!).getAllByRole('cell')[3]!.textContent).toBe('−50');
    expect(screen.getByText('Teamspiele zählen für jedes Mitglied, mit den Punkten des Teams.'));

    const masters = screen.getByRole('region', { name: 'Quizmaster' });
    expect(
      within(masters)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1BBen2 Abende moderiert', '2AAnna1 Abend moderiert']);
  });

  it('names everyone who shares the top spot', async () => {
    const tied: LeaderboardResponse = {
      players: [
        { ...board.players[0]!, wins: 1, games: 1 },
        { ...board.players[1]!, rank: 1, wins: 1, games: 1 },
      ],
      quizmasters: [],
    };
    mockApi({ ...signedIn, 'GET /api/leaderboard': () => jsonResponse(tied) });

    renderRoute('/leaderboard');

    const leaders = await screen.findByRole('region', { name: 'Gemeinsam ganz vorne' });
    expect(within(leaders).getByText('Carl & Anna')).toBeTruthy();
    expect(within(leaders).getByText('1 Sieg aus 1 Abend')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Quizmaster' })).toBeNull();
  });

  it('filters by period and mode', async () => {
    const fetchMock = mockApi({ ...signedIn, 'GET /api/leaderboard': () => jsonResponse(board) });

    renderRoute('/leaderboard');

    const period = await screen.findByRole('group', { name: 'Zeitraum' });
    const all = within(period).getByRole('button', { name: 'Gesamt' });
    expect(all.getAttribute('aria-pressed')).toBe('true');
    await screen.findByRole('table');
    expect(urls(fetchMock)).toContain('/api/leaderboard?period=all&mode=all');

    fireEvent.click(within(period).getByRole('button', { name: 'Dieses Jahr' }));
    await waitFor(() => expect(urls(fetchMock)).toContain('/api/leaderboard?period=year&mode=all'));
    expect(
      within(period).getByRole('button', { name: 'Dieses Jahr' }).getAttribute('aria-pressed'),
    ).toBe('true');

    const mode = screen.getByRole('group', { name: 'Spielart' });
    fireEvent.click(within(mode).getByRole('button', { name: 'Einzel' }));
    await waitFor(() =>
      expect(urls(fetchMock)).toContain('/api/leaderboard?period=year&mode=solo'),
    );
    // Solo games have no teams to explain.
    await waitFor(() =>
      expect(
        screen.queryByText('Teamspiele zählen für jedes Mitglied, mit den Punkten des Teams.'),
      ).toBeNull(),
    );
  });

  it('reads the filters from the link and ignores nonsense', async () => {
    const fetchMock = mockApi({ ...signedIn, 'GET /api/leaderboard': () => jsonResponse(board) });

    renderRoute('/leaderboard?period=90d&mode=quatsch');

    const period = await screen.findByRole('group', { name: 'Zeitraum' });
    expect(
      within(period).getByRole('button', { name: '90 Tage' }).getAttribute('aria-pressed'),
    ).toBe('true');
    await waitFor(() => expect(urls(fetchMock)).toContain('/api/leaderboard?period=90d&mode=all'));
  });

  it('says when there is nothing to rank yet', async () => {
    mockApi({
      ...signedIn,
      'GET /api/leaderboard': () => jsonResponse({ players: [], quizmasters: [] }),
    });

    renderRoute('/leaderboard');

    expect(
      await screen.findByText(
        'Noch kein gewerteter Abend. Nach dem ersten steht hier, wer vorne liegt.',
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Teams' }));
    expect(
      await screen.findByText('In diesem Zeitraum gibt es keinen gewerteten Abend.'),
    ).toBeTruthy();
  });

  it('offers a retry when loading fails', async () => {
    let calls = 0;
    mockApi({
      ...signedIn,
      'GET /api/leaderboard': () => {
        calls += 1;
        return calls === 1
          ? jsonResponse({ ok: false, code: 'INTERNAL' }, 500)
          : jsonResponse(board);
      },
    });

    renderRoute('/leaderboard');

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Das ließ sich gerade nicht laden.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Noch einmal versuchen' }));
    expect(await screen.findByRole('table')).toBeTruthy();
  });
});

describe('history', () => {
  it('lists the evenings by month and loads older ones', async () => {
    const pages = [
      {
        games: [
          evening('g-dec', '2026-12-05T21:30:00Z', { winners: ['Carl', 'Ben'] }),
          evening('g-nov', '2026-11-20T21:00:00Z', {
            quizTitle: 'Bens Musikquiz',
            host: ben,
            mode: 'teams',
            players: 4,
            winners: ['Rot'],
          }),
        ],
        next: 'cursor-1',
      },
      {
        games: [evening('g-oct', '2026-10-09T20:00:00Z', { winners: [] })],
        next: null,
      },
    ];
    let page = 0;
    const fetchMock = mockApi({
      ...signedIn,
      'GET /api/history': () => jsonResponse(pages[page++]),
    });

    renderRoute('/history');

    const december = await screen.findByRole('region', { name: 'Dezember 2026' });
    const first = within(december).getByRole('link', {
      name: 'Annas Filmabend, Samstag, 5. Dezember 2026',
    });
    expect(first.getAttribute('href')).toBe('/history/g-dec');
    expect(first.textContent).toContain('Host Anna · 3 Spieler');
    expect(first.textContent).toContain('Carl & Ben');

    const november = screen.getByRole('region', { name: 'November 2026' });
    const second = within(november).getByRole('link', { name: /^Bens Musikquiz/ });
    expect(second.textContent).toContain('Host Ben · 4 Spieler · Teams');
    expect(second.textContent).toContain('Rot');

    fireEvent.click(screen.getByRole('button', { name: 'Ältere Abende laden' }));
    const october = await screen.findByRole('region', { name: 'Oktober 2026' });
    expect(within(october).getByRole('link').textContent).toContain('Kein Sieger');
    expect(urls(fetchMock)).toContain('/api/history?before=cursor-1');
    expect(screen.queryByRole('button', { name: 'Ältere Abende laden' })).toBeNull();
  });

  it('says when there is no evening yet', async () => {
    mockApi({ ...signedIn, 'GET /api/history': () => jsonResponse({ games: [], next: null }) });

    renderRoute('/history');

    expect(
      await screen.findByText('Noch kein gewerteter Abend. Nach dem ersten Spiel steht er hier.'),
    ).toBeTruthy();
  });
});

const report: HistoryGame = {
  id: GAME_ID,
  quizTitle: 'Annas Filmabend',
  host: anna,
  mode: 'solo',
  startedAt: '2026-12-05T19:15:00Z',
  endedAt: '2026-12-05T21:00:00Z',
  players: 2,
  winners: ['Carl'],
  standings: [
    { name: 'Carl', color: '#ffc552', score: 300, rank: 1, winner: true, members: [] },
    { name: 'Ben', color: '#4fd1c5', score: -50, rank: 2, winner: false, members: [] },
  ],
  rounds: [
    {
      name: 'Filme',
      categories: [
        {
          name: 'Klassiker',
          questions: [
            {
              points: 100,
              played: true,
              prompt: { text: 'Wer spielte Rick?', image: null, clip: null },
              answer: { text: 'Humphrey Bogart', image: null, clip: null },
              attempts: [
                {
                  contestant: 'Ben',
                  player: null,
                  color: '#4fd1c5',
                  kind: 'turn',
                  correct: false,
                  delta: -50,
                },
                {
                  contestant: 'Carl',
                  player: null,
                  color: '#ffc552',
                  kind: 'buzz',
                  correct: true,
                  delta: 50,
                },
              ],
            },
            { points: 200, played: false, prompt: null, answer: null, attempts: [] },
          ],
        },
        {
          name: '',
          questions: [
            {
              points: 100,
              played: true,
              prompt: {
                text: '',
                image: { url: '/m/i1/main?e=1&s=a', thumbUrl: '/m/i1/thumb?e=1&s=a' },
                clip: null,
              },
              answer: {
                text: 'Der weiße Hai',
                image: null,
                clip: { kind: 'audio', url: '/m/a1/main?e=1&s=b', startMs: 12500, endMs: 30000 },
              },
              attempts: [
                {
                  contestant: 'Ben',
                  player: null,
                  color: '#4fd1c5',
                  kind: 'turn',
                  correct: false,
                  delta: -100,
                },
              ],
            },
            { points: 200, played: false, prompt: null, answer: null, attempts: [] },
          ],
        },
      ],
    },
    { name: null, categories: null },
  ],
  adjustments: [{ contestant: 'Carl', color: '#ffc552', delta: 100 }],
};

describe('game report', () => {
  it('shows the evening, the standings and every played question', async () => {
    mockApi({ ...signedIn, [`GET /api/history/${GAME_ID}`]: () => jsonResponse({ game: report }) });

    const { container } = renderRoute(`/history/${GAME_ID}`);

    expect(await screen.findByRole('heading', { level: 1, name: 'Annas Filmabend' })).toBeTruthy();
    expect(screen.getByText('Samstag, 5. Dezember 2026', { exact: false }).textContent).toBe(
      'Samstag, 5. Dezember 2026 · 20:15–22:00',
    );
    for (const fact of ['Host Anna', '2 Spieler', 'Einzel', '1 Std. 45 Min.']) {
      expect(screen.getByText(fact)).toBeTruthy();
    }

    const standings = screen.getByRole('region', { name: 'Endstand' });
    expect(within(standings).getByText('Gewonnen hat')).toBeTruthy();
    expect(
      within(standings)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1Carl300', '2Ben−50']);

    // The board at the end of the round: played fields link to their question.
    const boardTable = screen.getByRole('table', { name: 'Spielbrett Filme' });
    expect(
      within(boardTable)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Klassiker', 'Kategorie 2']);
    const right = within(boardTable).getByRole('link', { name: /richtig beantwortet/ });
    expect(right.getAttribute('href')).toBe('#f-0-0-0');
    expect(within(boardTable).getByRole('link', { name: /niemand lag richtig/ })).toBeTruthy();
    expect(within(boardTable).getAllByText(': nicht gespielt')).toHaveLength(2);

    const rick = container.querySelector<HTMLElement>('#f-0-0-0')!;
    expect(within(rick).getByText('Wer spielte Rick?')).toBeTruthy();
    expect(within(rick).getByText('Humphrey Bogart')).toBeTruthy();
    expect(
      within(within(rick).getByRole('list', { name: 'Antworten' }))
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['✗Benfalsch−50', '✓CarlrichtigBuzzer+50']);
    // Unplayed questions stay out of the report.
    expect(container.querySelector('#f-0-0-1')).toBeNull();

    // A category without a name gets the board's fallback.
    expect(screen.getByRole('heading', { level: 3, name: 'Kategorie 2' })).toBeTruthy();
    const shark = container.querySelector<HTMLElement>('#f-0-1-0')!;
    const image = within(shark).getByRole('img', { name: 'Bild zur Frage' });
    expect(image.getAttribute('src')).toBe('/m/i1/thumb?e=1&s=a');
    expect(within(shark).getByText('Der weiße Hai')).toBeTruthy();
    expect(shark.querySelector('audio')?.getAttribute('src')).toBe('/m/a1/main?e=1&s=b#t=12.5,30');

    expect(screen.getByText('Runde 2 wurde nicht gespielt.')).toBeTruthy();
    const adjustments = screen.getByRole('region', { name: 'Korrekturen des Hosts' });
    expect(within(adjustments).getByRole('listitem').textContent).toBe('Carl +100');
  });

  it('names team players with their team', async () => {
    const teams: HistoryGame = {
      ...report,
      mode: 'teams',
      standings: [
        {
          name: 'Rot',
          color: '#ff6b4f',
          score: 50,
          rank: 1,
          winner: true,
          members: ['Ben', 'Carl'],
        },
        { name: 'Blau', color: '#4fd1c5', score: 50, rank: 1, winner: true, members: ['Dora'] },
      ],
      rounds: [
        {
          name: 'Filme',
          categories: [
            {
              name: 'Klassiker',
              questions: [
                {
                  points: 100,
                  played: true,
                  prompt: { text: 'Wer spielte Rick?', image: null, clip: null },
                  answer: { text: 'Humphrey Bogart', image: null, clip: null },
                  attempts: [
                    {
                      contestant: 'Rot',
                      player: 'Carl',
                      color: '#ff6b4f',
                      kind: 'buzz',
                      correct: true,
                      delta: 50,
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      adjustments: [],
    };
    mockApi({ ...signedIn, [`GET /api/history/${GAME_ID}`]: () => jsonResponse({ game: teams }) });

    renderRoute(`/history/${GAME_ID}`);

    const standings = await screen.findByRole('region', { name: 'Endstand' });
    expect(within(standings).getByText('Gleichstand – gewonnen haben')).toBeTruthy();
    expect(within(standings).getByText('Rot & Blau')).toBeTruthy();
    expect(within(standings).getByText('Ben, Carl')).toBeTruthy();
    expect(screen.getByText('Carl für Rot')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Korrekturen des Hosts' })).toBeNull();
  });

  it('explains evenings that do not exist', async () => {
    mockApi({
      ...signedIn,
      [`GET /api/history/${GAME_ID}`]: () => jsonResponse({ ok: false, code: 'NOT_FOUND' }, 404),
    });

    renderRoute(`/history/${GAME_ID}`);

    expect(
      await screen.findByText('Diesen Abend gibt es nicht, oder er wurde nicht gewertet.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: '← Alle Abende' }).getAttribute('href')).toBe(
      '/history',
    );
  });
});
