import type { GameView } from '@quizzer/engine';
import type { HostCommand } from '@quizzer/shared';
import {
  buildQuiz,
  fixtureMediaInfo,
  type Scenario,
  scenario,
  youtubeIdFor,
} from '@quizzer/engine/testing';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { anna } from '../editor/testing';
import { fakeYouTube } from '../media/testing';
import { SoundEffects } from '../media/effects';
import { resetYouTubeApi, YT_STATE } from '../media/youtube';
import type * as SocketModule from '../realtime/socket';
import { FakeSocket, type PendingRequest } from '../realtime/testing';
import { jsonResponse, mockApi, renderRoute } from '../test-utils';
import { IDLE_MS } from './Presentation';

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

const GAME_ID = '22222222-2222-4222-8222-222222222222';
const CODE = 'K7QM2X';

let socket: FakeSocket;

beforeEach(() => {
  socket = new FakeSocket();
  sockets.current = socket;
  mockApi({
    'GET /api/health': () => jsonResponse({ ok: true, appName: 'Dinopardy!' }),
    'GET /api/me': () => jsonResponse({ user: { ...anna, isAdmin: false } }),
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

let rev = 0;

/** Opens the game page (or its presentation) and answers the join with `view`. */
async function openGame(view: GameView, { present = false } = {}) {
  rev = 1;
  renderRoute(present ? `/play/${CODE}/present` : `/play/${CODE}`);
  await waitFor(() => expect(socket.has('game:join')).toBe(true));
  const join = socket.take('game:join');
  // The presentation watches: it never sees an answer before the reveal.
  expect(join.payload).toEqual(present ? { code: CODE, as: 'spectator' } : { code: CODE });
  await server(() =>
    join.resolve({
      ok: true,
      data: { gameId: GAME_ID, code: CODE, quizTitle: 'Testquiz', role: view.role, rev, view },
    }),
  );
}

/** The server sends the next revision. */
async function update(view: GameView) {
  rev += 1;
  await server(() => socket.receive('game:state', { gameId: GAME_ID, rev, view }));
}

async function nextRequest(event: string): Promise<PendingRequest> {
  await waitFor(() => expect(socket.has(event)).toBe(true));
  return socket.take(event);
}

/** Expects `cmd` from the page, accepts it and sends the view after `step`. */
async function expectCommand(cmd: unknown, step: () => void, view: () => GameView) {
  const request = await nextRequest('game:cmd');
  expect(request.payload).toMatchObject({ gameId: GAME_ID, cmd });
  await server(() => request.resolve({ ok: true, data: { rev: rev + 1 } }));
  step();
  await update(view());
}

const button = (name: string | RegExp, container: HTMLElement = document.body) =>
  within(container).getByRole('button', { name });

describe('game page', () => {
  it('shows the lobby with the code, and the host starts the game', async () => {
    const game = scenario().join('anna', 'ben');
    await openGame(game.hostView());

    const invite = screen.getByRole('region', { name: 'Code' });
    expect(within(invite).getByText(CODE)).toBeTruthy();
    const players = screen.getByRole('region', { name: /^Spieler \(2 von \d+\)$/ });
    expect(within(players).getByText('anna')).toBeTruthy();
    expect(within(players).getByText('ben')).toBeTruthy();
    expect(screen.getByText('Host')).toBeTruthy();

    fireEvent.click(button('Spiel starten'));
    const request = await nextRequest('game:cmd');
    // Hosts send the revision they see.
    expect(request.payload).toEqual({ gameId: GAME_ID, rev: 1, cmd: { type: 'startGame' } });
    expect(button('Spiel starten')).toHaveProperty('disabled', true);
    await server(() => request.resolve({ ok: true, data: { rev: 2 } }));
    game.start({ turn: 'anna' });
    await update(game.hostView());

    expect(screen.getByRole('region', { name: 'Spielbrett' })).toBeTruthy();
    expect(screen.getByRole('article', { name: 'anna: 0, ist dran' })).toBeTruthy();
    expect(screen.getByRole('article', { name: 'ben: 0' })).toBeTruthy();
  });

  it('copies the link to the game with a click on the code', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      await openGame(scenario().join('anna', 'ben').start({ turn: 'anna' }).playerView('ben'));
      const code = button(`Link kopieren (Code ${CODE})`);
      expect(code.textContent).toBe(`Code${CODE}`);
      fireEvent.click(code);
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/play/${CODE}`);
      expect(await screen.findByText('Link kopiert')).toBeTruthy();
      expect(code.textContent).toBe(`Kopiert${CODE}`);
      // Only hosts open the presentation.
      expect(screen.queryByRole('link', { name: 'Präsentation' })).toBeNull();
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('lets players wait in the lobby and the host remove them', async () => {
    const game = scenario().join('anna', 'ben');
    await openGame(game.playerView('ben'));
    expect(screen.getByText('Gleich geht’s los – der Host startet das Spiel.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Spiel starten' })).toBeNull();
    expect(screen.getByText('(du)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /entfernen/ })).toBeNull();

    cleanup();
    await openGame(game.hostView());
    fireEvent.click(button('ben entfernen'));
    expect(socket.has('game:cmd')).toBe(false);
    fireEvent.click(button(/ben entfernen/));
    const request = await nextRequest('game:cmd');
    expect(request.payload).toMatchObject({ cmd: { type: 'kick', playerId: 'ben' } });
  });

  it('shows players the open question, and they buzz once the buzzer is free', async () => {
    const game = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0');
    await openGame(game.playerView('ben'));

    const dialog = screen.getByRole('dialog', { name: '«C:r0c0» für 100' });
    expect(within(dialog).getByText('«P:r0c0q0»')).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toBe('anna ist dran');
    expect(within(dialog).queryByRole('button', { name: 'BUZZER' })).toBeNull();
    // Nothing of the answer before the reveal.
    expect(document.body.textContent).not.toContain('«A:');
    expect(document.body.textContent).not.toContain('«N:');

    game.wrong();
    await update(game.playerView('ben'));
    expect(within(dialog).getByRole('status').textContent).toBe(
      'Buzzer frei – wer übernimmt die Frage?',
    );
    expect(within(dialog).getByRole('progressbar', { name: 'Verbleibende Zeit' })).toBeTruthy();
    expect(within(dialog).getByText('anna: falsch (−50)')).toBeTruthy();
    const windowId = game.question.buzzWindow!.id;

    // A failed buzz can be tried again, here with the space bar.
    fireEvent.click(button('BUZZER', dialog));
    let request = await nextRequest('game:cmd');
    expect(request.payload).toEqual({ gameId: GAME_ID, cmd: { type: 'buzz', windowId } });
    expect(button('Gebuzzert …', dialog)).toHaveProperty('disabled', true);
    await server(() => request.reject(new Error('operation has timed out')));
    expect(screen.getByText('Das hat nicht geklappt.')).toBeTruthy();

    fireEvent.keyDown(document.body, { code: 'Space' });
    request = await nextRequest('game:cmd');
    expect(request.payload).toEqual({ gameId: GAME_ID, cmd: { type: 'buzz', windowId } });
    await server(() => request.resolve({ ok: true, data: { rev: rev + 1 } }));
    game.buzz('ben');
    await update(game.playerView('ben'));
    expect(within(dialog).getByRole('status').textContent).toBe(
      'ben hat die Frage per Buzzer übernommen',
    );
    expect(within(dialog).queryByRole('button', { name: /BUZZER|Gebuzzert/ })).toBeNull();

    game.right();
    await update(game.playerView('ben'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: '«C:r0c0» für 100, gespielt' })).toBeTruthy();
    expect(screen.getByRole('article', { name: /^ben: 50/ })).toBeTruthy();
  });

  it('lets the host open, judge, undo, reveal and close a question', async () => {
    const game = scenario().join('anna', 'ben').start({ turn: 'anna' });
    await openGame(game.hostView());

    fireEvent.click(button('«C:r0c0» für 100'));
    await expectCommand(
      { type: 'openTile', questionId: 'r0c0q0' },
      () => game.open('r0c0q0'),
      () => game.hostView(),
    );
    const dialog = screen.getByRole('dialog', { name: '«C:r0c0» für 100' });
    // Hosts see the answer and their notes before everyone else.
    expect(within(dialog).getByText('Antwort – sehen nur die Hosts')).toBeTruthy();
    expect(within(dialog).getByText('«A:r0c0q0»')).toBeTruthy();
    expect(within(dialog).getByText('«N:r0c0q0»')).toBeTruthy();
    expect(button(/^Rückgängig: Feld «C:r0c0» für 100/, dialog)).toBeTruthy();

    fireEvent.click(button('Falsch', dialog));
    await expectCommand(
      { type: 'judge', correct: false },
      () => game.wrong(),
      () => game.hostView(),
    );
    // While the buzzer is open there is nobody to judge.
    expect(button('Richtig', dialog)).toHaveProperty('disabled', true);
    expect(button('Buzzer überspringen', dialog)).toBeTruthy();

    fireEvent.click(button(/^Rückgängig: anna falsch \(−50\)$/, dialog));
    const undo = await nextRequest('game:undo');
    expect(undo.payload).toEqual({ gameId: GAME_ID, rev });
    await server(() => undo.resolve({ ok: true, data: { rev: rev + 1 } }));
    game.undo();
    await update(game.hostView());
    expect(button('Richtig', dialog)).toHaveProperty('disabled', false);

    fireEvent.click(button('Antwort zeigen', dialog));
    await expectCommand(
      { type: 'reveal' },
      () => game.reveal(),
      () => game.hostView(),
    );
    expect(within(dialog).getByLabelText('Antwort').textContent).toBe('«A:r0c0q0»');
    expect(within(dialog).queryByRole('button', { name: 'Antwort zeigen' })).toBeNull();

    fireEvent.click(button('Frage schließen', dialog));
    await expectCommand(
      { type: 'closeQuestion' },
      () => game.close(),
      () => game.hostView(),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    // Closed without a wrong answer: the tile stays open.
    expect(button('«C:r0c0» für 100')).toHaveProperty('disabled', false);
  });

  it('tells the host when a command came too late', async () => {
    const game = scenario().join('anna', 'ben').start({ turn: 'anna' });
    await openGame(game.hostView());
    fireEvent.click(button('«C:r0c0» für 100'));
    const request = await nextRequest('game:cmd');
    await server(() => request.resolve({ ok: false, code: 'STALE_REV' }));
    expect(
      screen.getByText('Gerade hat sich etwas geändert. Bitte prüfen und noch einmal klicken.'),
    ).toBeTruthy();
  });

  it('lets the host correct scores, give the turn and switch rounds', async () => {
    const game = scenario().join('anna', 'ben').start({ turn: 'anna' });
    await openGame(game.hostView());

    fireEvent.click(button('Punkte von ben korrigieren'));
    fireEvent.change(screen.getByLabelText('Punkte (+/−)'), { target: { value: '−50' } });
    fireEvent.click(button('Übernehmen'));
    await expectCommand(
      { type: 'adjustScore', contestantId: 'ben', delta: -50 },
      () => game.adjust('ben', -50),
      () => game.hostView(),
    );
    expect(screen.getByRole('article', { name: 'ben: −50' })).toBeTruthy();
    expect(screen.queryByLabelText('Punkte (+/−)')).toBeNull();

    fireEvent.click(button('ben ist dran'));
    await expectCommand(
      { type: 'setTurn', contestantId: 'ben' },
      () => game.setTurn('ben'),
      () => game.hostView(),
    );
    expect(screen.getByRole('article', { name: 'ben: −50, ist dran' })).toBeTruthy();

    const rounds = screen.getByRole('group', { name: 'Runde wählen' });
    expect(button('«R:r0»', rounds).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button('«R:r1»', rounds));
    await expectCommand(
      { type: 'switchRound', roundIndex: 1 },
      () => game.switchRound(1),
      () => game.hostView(),
    );
    expect(button('«R:r1»', rounds).getAttribute('aria-pressed')).toBe('true');
    expect(button('«C:r1c0» für 200')).toBeTruthy();
  });

  it('celebrates the winners and shows the result once the game is over', async () => {
    const game = winnerScenario();
    game.host({ type: 'showFinale' });
    await openGame(game.playerView('ben'));

    const finale = screen.getByRole('dialog', { name: 'Gewonnen hat' });
    expect(within(finale).getByText('anna', { selector: 'p' })).toBeTruthy();
    const ranking = within(finale).getByRole('list', { name: 'Endstand' });
    expect(
      within(ranking)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['1.anna100', '2.ben0']);
    fireEvent.click(button('Schließen', finale));
    expect(screen.queryByRole('dialog')).toBeNull();

    game.end(true);
    await update(game.playerView('ben'));
    expect(screen.getByText('Gewonnen hat')).toBeTruthy();
    expect(screen.queryByText('Dieses Spiel zählt nicht für Leaderboard und Historie.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Zur Übersicht' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('link', { name: 'Zum Spielbericht' }).getAttribute('href')).toBe(
      `/history/${GAME_ID}`,
    );
  });

  it('lets the host go back to the board or end the game from the finale', async () => {
    const game = winnerScenario();
    await openGame(game.hostView());

    fireEvent.click(button('Siegerehrung'));
    await expectCommand(
      { type: 'showFinale' },
      () => game.host({ type: 'showFinale' }),
      () => game.hostView(),
    );
    const finale = screen.getByRole('dialog', { name: 'Gewonnen hat' });
    fireEvent.click(button('Zurück zum Brett', finale));
    await expectCommand(
      { type: 'hideFinale' },
      () => game.host({ type: 'hideFinale' }),
      () => game.hostView(),
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    // Ending from the host bar, here without recording.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Für Leaderboard und Historie werten' }));
    fireEvent.click(button('Spiel beenden'));
    fireEvent.click(button('Wirklich?'));
    await expectCommand(
      { type: 'endGame', record: false },
      () => game.end(false),
      () => game.hostView(),
    );
    expect(screen.getByText('Dieses Spiel zählt nicht für Leaderboard und Historie.')).toBeTruthy();
    // Not recorded: there is no report to go to.
    expect(screen.queryByRole('link', { name: 'Zum Spielbericht' })).toBeNull();
  });

  it('explains games that ended before the first question', async () => {
    const game = scenario().join('anna', 'ben').start({ turn: 'anna' }).end(true);
    await openGame(game.playerView('ben'));
    expect(
      screen.getByText('Das Spiel wurde beendet, bevor eine Frage gespielt war.'),
    ).toBeTruthy();
  });

  it('explains unknown codes', async () => {
    renderRoute(`/play/${CODE.toLowerCase()}`);
    const join = await nextRequest('game:join');
    expect(join.payload).toEqual({ code: CODE });
    await server(() => join.resolve({ ok: false, code: 'NOT_FOUND' }));
    expect(screen.getByRole('alert').textContent).toBe('Zu diesem Code gibt es kein Spiel.');
    expect(screen.getByRole('link', { name: 'Zur Übersicht' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Zuschauen' })).toBeNull();
  });

  it('offers to watch a full game', async () => {
    renderRoute(`/play/${CODE}`);
    const join = await nextRequest('game:join');
    await server(() => join.resolve({ ok: false, code: 'GAME_FULL' }));
    expect(screen.getByRole('alert').textContent).toBe('Das Spiel ist schon voll.');

    fireEvent.click(button('Zuschauen'));
    const watch = await nextRequest('game:join');
    expect(watch.payload).toEqual({ code: CODE, as: 'spectator' });
    const view = scenario().join('anna', 'ben').playerView(null);
    await server(() =>
      watch.resolve({
        ok: true,
        data: { gameId: GAME_ID, code: CODE, quizTitle: 'Testquiz', role: 'spectator', rev, view },
      }),
    );
    expect(screen.getByText('Du schaust zu.')).toBeTruthy();
    expect(screen.getByText('Zuschauer')).toBeTruthy();
  });

  it('shows the not-found page for malformed codes', async () => {
    renderRoute('/play/nope');
    expect(await screen.findByRole('heading', { name: /nicht gefunden/i })).toBeTruthy();
    expect(socket.has('game:join')).toBe(false);
  });

  it('shows when the connection is gone', async () => {
    await openGame(scenario().join('anna', 'ben').playerView('ben'));
    await server(() => socket.disconnect());
    expect(
      screen.getByText('Keine Verbindung zum Server – es geht weiter, sobald sie zurück ist.'),
    ).toBeTruthy();
  });
});

describe('media in the question', () => {
  // r0c0q1 («C:r0c0» für 200) of the media fixture: the question has an image and a video that
  // only plays its sound, the answer an image and an audio clip; every file lasts 30 seconds.
  const mediaGame = () => {
    const quiz = buildQuiz({ media: true });
    const game = scenario({ quiz });
    game.session.media = fixtureMediaInfo(quiz);
    return game.join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q1');
  };
  const dialog = () => screen.getByRole('dialog', { name: '«C:r0c0» für 200' });
  const clipState = (text: string) => within(dialog()).getByText(text);
  const clipElement = (src: string) => {
    const element = document.querySelector<HTMLVideoElement>(`video[src="${src}"]`);
    if (!element) throw new Error(`no element plays ${src}`);
    return element;
  };

  it('plays the clips for players too, and tells the host once they are loaded', async () => {
    const game = mediaGame();
    await openGame(game.playerView('ben'));
    const image = within(dialog()).getByRole('img', { name: 'Bild zur Frage' });
    expect(image.getAttribute('src')).toBe('/m/img-p-r0c0q1/main?s=sig');
    // A video that only plays its sound: a hidden picture, announced as audio.
    const video = clipElement('/m/vid-p-r0c0q1/main?s=sig');
    expect(dialog().contains(video)).toBe(true);
    expect(video.hidden).toBe(true);
    expect(within(dialog()).getByText(/Audio-Clip/).textContent).toBe('♪Audio-Clip');
    expect(clipState('Wird geladen …')).toBeTruthy();
    // Players follow the host: no controls, a bar shows the position.
    expect(within(dialog()).queryByRole('button', { name: /Abspielen/ })).toBeNull();
    expect(within(dialog()).getByRole('progressbar', { name: 'Position im Clip' })).toBeTruthy();

    await server(() => video.dispatchEvent(new Event('canplaythrough')));
    const report = await nextRequest('game:cmd');
    expect(report.payload).toEqual({
      gameId: GAME_ID,
      cmd: { type: 'mediaReady', openedAt: game.question.openedAt, slot: 'prompt', ready: true },
    });
    await server(() => report.resolve({ ok: true, data: { rev: rev + 1 } }));
    expect(clipState('Bereit')).toBeTruthy();

    game.host({ type: 'media', slot: 'prompt', action: 'play' });
    await update(game.playerView('ben'));
    expect(clipState('Läuft')).toBeTruthy();

    // After a reconnect the server has forgotten the report: the page sends it again.
    await server(() => socket.disconnect());
    await server(() => socket.reconnect());
    const join = await nextRequest('game:join');
    await server(() =>
      join.resolve({
        ok: true,
        data: {
          gameId: GAME_ID,
          code: CODE,
          quizTitle: 'Testquiz',
          role: 'player',
          rev,
          view: game.playerView('ben'),
        },
      }),
    );
    expect((await nextRequest('game:cmd')).payload).toMatchObject({
      cmd: { type: 'mediaReady', slot: 'prompt', ready: true },
    });
  });

  it('shows the answer media only after the reveal, without stopping the question clip', async () => {
    const game = mediaGame();
    await openGame(game.playerView('ben'));
    const promptClip = clipElement('/m/vid-p-r0c0q1/main?s=sig');
    expect(within(dialog()).queryByRole('img', { name: 'Bild zur Antwort' })).toBeNull();
    expect(document.querySelector('video[src*="aud-a-"]')).toBeNull();

    game.reveal();
    await update(game.playerView('ben'));
    expect(within(dialog()).getByLabelText('Antwort').textContent).toBe('«A:r0c0q1»');
    const answerImage = within(dialog()).getByRole('img', { name: 'Bild zur Antwort' });
    expect(answerImage.getAttribute('src')).toBe('/m/img-a-r0c0q1/main?s=sig');
    expect(dialog().contains(clipElement('/m/aud-a-r0c0q1/main?s=sig'))).toBe(true);
    expect(clipElement('/m/vid-p-r0c0q1/main?s=sig')).toBe(promptClip);

    // Closed: both elements stop and let go of their files.
    game.close();
    await update(game.playerView('ben'));
    expect(document.querySelector('video[src]')).toBeNull();
  });

  it('lets the host play, pause and seek the clip and see who has loaded it', async () => {
    const game = mediaGame();
    await openGame(game.hostView());
    expect(
      within(dialog()).getByRole('img', { name: 'Bild zur Antwort' }).getAttribute('src'),
    ).toBe('/m/img-a-r0c0q1/main?s=sig');
    expect(within(dialog()).getByText(/zur Antwort – erscheint beim Aufdecken/).textContent).toBe(
      '♪Audio-Clip zur Antwort – erscheint beim Aufdecken.',
    );
    expect(within(dialog()).getByText('0/2 bereit').getAttribute('title')).toBe(
      'Lädt noch: anna, ben',
    );
    game.player('anna', {
      type: 'mediaReady',
      openedAt: game.question.openedAt,
      slot: 'prompt',
      ready: true,
    });
    await update(game.hostView());
    expect(within(dialog()).getByText('1/2 bereit').getAttribute('title')).toBe('Lädt noch: ben');
    game.player('ben', {
      type: 'mediaReady',
      openedAt: game.question.openedAt,
      slot: 'prompt',
      ready: true,
    });
    await update(game.hostView());
    expect(within(dialog()).getByText('Alle bereit')).toBeTruthy();

    fireEvent.click(button('Abspielen', dialog()));
    await expectCommand(
      { type: 'media', slot: 'prompt', action: 'play' },
      () => game.host({ type: 'media', slot: 'prompt', action: 'play' }),
      () => game.hostView(),
    );
    expect(clipState('Läuft')).toBeTruthy();
    fireEvent.click(button('Pause', dialog()));
    await expectCommand(
      { type: 'media', slot: 'prompt', action: 'pause' },
      () => game.host({ type: 'media', slot: 'prompt', action: 'pause' }),
      () => game.hostView(),
    );

    const position = within(dialog()).getByRole('slider', { name: 'Position im Clip' });
    expect(position.getAttribute('max')).toBe('30000');
    fireEvent.change(position, { target: { value: '12500' } });
    await expectCommand(
      { type: 'media', slot: 'prompt', action: 'seek', posMs: 12_500 },
      () => game.host({ type: 'media', slot: 'prompt', action: 'seek', posMs: 12_500 }),
      () => game.hostView(),
    );
    expect(position.getAttribute('aria-valuetext')).toBe('0:12');
    expect(clipState('Pausiert')).toBeTruthy();

    fireEvent.click(button('Von vorn', dialog()));
    await expectCommand(
      { type: 'media', slot: 'prompt', action: 'restart' },
      () => game.host({ type: 'media', slot: 'prompt', action: 'restart' }),
      () => game.hostView(),
    );
  });

  it('shows images as large as the screen', async () => {
    const game = mediaGame();
    await openGame(game.playerView('ben'));
    const zoomButton = button('Bild vergrößern', dialog());
    fireEvent.click(zoomButton);
    const close = button('Vergrößerung schließen');
    expect(close.querySelector('img')?.getAttribute('src')).toBe('/m/img-p-r0c0q1/main?s=sig');
    expect(document.activeElement).toBe(close);
    // Escape closes the large view, the question stays.
    fireEvent.keyDown(close, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Vergrößerung schließen' })).toBeNull();
    expect(document.activeElement).toBe(zoomButton);

    fireEvent.click(within(dialog()).getByRole('img', { name: 'Bild zur Frage' }));
    fireEvent.click(button('Vergrößerung schließen'));
    expect(screen.queryByRole('button', { name: 'Vergrößerung schließen' })).toBeNull();
  });

  describe('in stages', () => {
    // r0c0q0 («C:r0c0» für 100) of the media fixture: a blurred image in three stages.
    const stagedGame = () => {
      const quiz = buildQuiz({ media: true });
      const game = scenario({ quiz });
      game.session.media = fixtureMediaInfo(quiz);
      return game.join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0');
    };
    const staged = () => screen.getByRole('dialog', { name: '«C:r0c0» für 100' });
    const shown = () => within(staged()).getByRole('img', { name: 'Bild zur Frage' });
    const stage = (step: number) => `/m/img-p-r0c0q0/blur-3-${step}?s=sig`;
    const whole = '/m/img-p-r0c0q0/main?s=sig';

    it('lets the host uncover the image stage by stage, seeing all of it meanwhile', async () => {
      const game = stagedGame();
      await openGame(game.hostView());
      expect(shown().getAttribute('src')).toBe(stage(0));
      expect(within(staged()).getByRole('status', { name: 'Stufe 1 von 3' })).toBeTruthy();
      const inset = within(staged()).getByRole('img', { name: 'Das ganze Bild – siehst nur du' });
      expect(inset.getAttribute('src')).toBe(whole);
      const controls = within(staged()).getByRole('group', { name: 'Bild aufdecken' });
      expect(button('Eine Stufe zurück', controls).hasAttribute('disabled')).toBe(true);

      fireEvent.click(button('Schärfer', controls));
      await expectCommand(
        { type: 'setImageStep', step: 1 },
        () => game.host({ type: 'setImageStep', step: 1 }),
        () => game.hostView(),
      );
      expect(shown().getAttribute('src')).toBe(stage(1));
      expect(within(staged()).getByRole('status', { name: 'Stufe 2 von 3' })).toBeTruthy();

      fireEvent.click(button('Ganz zeigen', controls));
      await expectCommand(
        { type: 'setImageStep', step: 3 },
        () => game.host({ type: 'setImageStep', step: 3 }),
        () => game.hostView(),
      );
      expect(shown().getAttribute('src')).toBe(whole);
      expect(within(staged()).queryByRole('status', { name: /^Stufe/ })).toBeNull();
      expect(within(staged()).queryByRole('img', { name: /siehst nur du/ })).toBeNull();
      expect(within(controls).getByText('Ganz zu sehen')).toBeTruthy();
      expect(button('Schärfer', controls).hasAttribute('disabled')).toBe(true);

      // One stage back.
      fireEvent.click(button('Eine Stufe zurück', controls));
      await expectCommand(
        { type: 'setImageStep', step: 2 },
        () => game.host({ type: 'setImageStep', step: 2 }),
        () => game.hostView(),
      );
      expect(shown().getAttribute('src')).toBe(stage(2));
      // The large view shows the host the whole image.
      fireEvent.click(button('Bild vergrößern', staged()));
      expect(button('Vergrößerung schließen').querySelector('img')?.getAttribute('src')).toBe(
        whole,
      );
    });

    it('shows players the stage only, and fades each new stage in over the last', async () => {
      const game = stagedGame();
      await openGame(game.playerView('ben'));
      expect(shown().getAttribute('src')).toBe(stage(0));
      expect(within(staged()).getByRole('status', { name: 'Stufe 1 von 3' })).toBeTruthy();
      expect(within(staged()).queryByRole('group', { name: 'Bild aufdecken' })).toBeNull();
      expect(within(staged()).queryByRole('img', { name: /siehst nur du/ })).toBeNull();
      fireEvent.click(button('Bild vergrößern', staged()));
      const close = button('Vergrößerung schließen');
      expect(close.querySelector('img')?.getAttribute('src')).toBe(stage(0));
      fireEvent.click(close);

      fireEvent.load(shown());
      game.host({ type: 'setImageStep', step: 1 });
      await update(game.playerView('ben'));
      // The new stage loads on top; the last one stays visible below until it has faded in.
      const layers = () =>
        [...staged().querySelectorAll('img')].map((img) => img.getAttribute('src'));
      expect(layers()).toEqual([stage(0), stage(1)]);
      expect(shown().getAttribute('src')).toBe(stage(1));
      fireEvent.load(shown());
      await waitFor(() => expect(layers()).toEqual([stage(1)]), { timeout: 2000 });

      // The answer shows the whole image.
      game.reveal();
      await update(game.playerView('ben'));
      expect(shown().getAttribute('src')).toBe(whole);
      expect(within(staged()).queryByRole('status', { name: /^Stufe/ })).toBeNull();
    });
  });

  it('asks for a click when the browser holds the sound back', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('no gesture yet', 'NotAllowedError'));
    const game = mediaGame();
    // The host starts the clip now (the scenario's clock is years behind otherwise).
    game.now = Date.now();
    game.host({ type: 'media', slot: 'prompt', action: 'play' });
    await openGame(game.playerView('ben'));
    const alert = await within(dialog()).findByRole('alert');
    expect(alert.textContent).toContain('Dein Browser hat den Ton angehalten.');
    expect(play).toHaveBeenCalledTimes(1);

    fireEvent.click(within(alert).getByRole('button', { name: 'Ton einschalten' }));
    expect(play).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(within(dialog()).queryByRole('alert')).toBeNull());
  });
});

describe('YouTube clips', () => {
  // r0c1q0 («C:r0c1» für 100) of the media fixture: the question plays the first 10 seconds of
  // a YouTube video.
  let youtube: ReturnType<typeof fakeYouTube>;
  beforeEach(() => {
    youtube = fakeYouTube();
    window.YT = youtube.YT;
  });
  afterEach(() => {
    delete window.YT;
    resetYouTubeApi();
  });

  const youtubeGame = (hideVideo = false) => {
    const quiz = buildQuiz({ media: true });
    const clip = quiz.rounds[0]!.categories[1]!.questions[0]!.prompt.clip;
    if (clip?.kind === 'youtube') clip.hideVideo = hideVideo;
    const game = scenario({ quiz });
    game.session.media = fixtureMediaInfo(quiz);
    game.now = Date.now();
    return game.join('anna', 'ben').start({ turn: 'anna' }).open('r0c1q0');
  };
  const dialog = () => screen.getByRole('dialog', { name: '«C:r0c1» für 100' });
  const cover = () => within(dialog()).getByTestId('youtube-cover');
  const player = async () => {
    await waitFor(() => expect(youtube.players).toHaveLength(1));
    return youtube.players[0]!;
  };

  it('plays the video for everyone under a cover that lifts only while it plays', async () => {
    const game = youtubeGame();
    await openGame(game.playerView('ben'));
    expect(within(dialog()).getByText(/YouTube-Clip/).textContent).toBe('▶YouTube-Clip');
    const yt = await player();
    expect(yt.options.videoId).toBe(youtubeIdFor('r0c1q0'));
    expect(dialog().contains(yt.iframe)).toBe(true);
    expect(cover().dataset.covered).toBe('true');

    await server(() => yt.ready());
    const report = await nextRequest('game:cmd');
    expect(report.payload).toMatchObject({
      cmd: { type: 'mediaReady', slot: 'prompt', ready: true },
    });
    await server(() => report.resolve({ ok: true, data: { rev: rev + 1 } }));
    expect(within(dialog()).getByText('Bereit')).toBeTruthy();

    game.host({ type: 'media', slot: 'prompt', action: 'play' });
    await update(game.playerView('ben'));
    await waitFor(() => expect(yt.calls).toContain('play'));
    // Starting, it would show the thumbnail; playing, the picture.
    await server(() => yt.change(YT_STATE.BUFFERING));
    expect(cover().dataset.covered).toBe('true');
    await server(() => yt.change(YT_STATE.PLAYING));
    expect(cover().dataset.covered).toBe('false');
    await server(() => yt.change(YT_STATE.BUFFERING));
    expect(cover().dataset.covered).toBe('false');
    await server(() => yt.change(YT_STATE.PAUSED));
    expect(cover().dataset.covered).toBe('true');
  });

  it('keeps a sound-only video covered and says when YouTube refuses it', async () => {
    const game = youtubeGame(true);
    await openGame(game.playerView('ben'));
    expect(within(dialog()).getByText(/YouTube-Clip/).textContent).toBe('♪YouTube-Clip');
    const yt = await player();
    await server(() => yt.ready());
    game.host({ type: 'media', slot: 'prompt', action: 'play' });
    await update(game.playerView('ben'));
    await server(() => yt.change(YT_STATE.PLAYING));
    expect(cover().dataset.covered).toBe('true');

    await server(() => yt.fail(150));
    expect(within(dialog()).getByRole('alert').textContent).toBe(
      'Der Besitzer erlaubt das Abspielen auf anderen Seiten nicht – dieses Video läuft nur auf YouTube.',
    );
    expect(within(dialog()).getByText('Geht nicht')).toBeTruthy();
  });

  it('says so when the YouTube player cannot be loaded at all', async () => {
    delete window.YT;
    const game = youtubeGame();
    await openGame(game.playerView('ben'));
    const script = document.head.querySelector('script[src*="youtube.com/iframe_api"]');
    await server(() => script?.dispatchEvent(new Event('error')));
    expect((await within(dialog()).findByRole('alert')).textContent).toMatch(
      /^YouTube ist nicht erreichbar/,
    );
  });
});

describe('team mode', () => {
  /** Accepts the next command and applies what the page actually sent to the scenario. */
  async function applyHostCommand(game: Scenario) {
    const request = await nextRequest('game:cmd');
    const { cmd } = request.payload as { cmd: HostCommand };
    await server(() => request.resolve({ ok: true, data: { rev: rev + 1 } }));
    game.host(cmd);
    await update(game.hostView());
    return cmd;
  }

  it('lets the host switch to teams and build them', async () => {
    const game = scenario().join('anna', 'ben', 'carl');
    await openGame(game.hostView());

    fireEvent.click(button('Teams'));
    expect(await applyHostCommand(game)).toEqual({ type: 'setMode', mode: 'teams' });
    expect(button('Teams').getAttribute('aria-pressed')).toBe('true');
    // Everyone is put in the smallest team: anna and carl in Rot, ben in Blau.
    const red = game.team('Team Rot');
    const blue = game.team('Team Blau');
    expect(
      within(screen.getByRole('listitem', { name: 'Team Rot' })).getByText('carl'),
    ).toBeTruthy();
    expect(
      within(screen.getByRole('listitem', { name: 'Team Blau' })).getByText('ben'),
    ).toBeTruthy();

    // Carl moves to Blau with the ⇄ picker.
    fireEvent.change(screen.getByRole('combobox', { name: 'Team von carl' }), {
      target: { value: blue },
    });
    expect(await applyHostCommand(game)).toEqual({
      type: 'assignTeam',
      playerId: 'carl',
      teamId: blue,
    });
    expect(
      within(screen.getByRole('listitem', { name: 'Team Blau' })).getByText('carl'),
    ).toBeTruthy();

    // Rot gets a name of its own; Enter saves it.
    const name = screen.getByRole('textbox', { name: 'Name von Team Rot' });
    act(() => name.focus());
    fireEvent.change(name, { target: { value: '  Raptoren ' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    expect(await applyHostCommand(game)).toEqual({
      type: 'renameTeam',
      teamId: red,
      name: 'Raptoren',
    });
    expect(screen.getByRole('listitem', { name: 'Raptoren' })).toBeTruthy();

    // A third team comes and goes; with two teams there is nothing to remove.
    expect(screen.queryByRole('button', { name: 'Team Blau entfernen' })).toBeNull();
    fireEvent.click(button('+ Team'));
    expect(await applyHostCommand(game)).toEqual({
      type: 'setTeams',
      teams: [
        { id: red, name: 'Raptoren', memberIds: ['anna'] },
        { id: blue, name: 'Team Blau', memberIds: ['ben', 'carl'] },
        { id: null, name: 'Team Grün', memberIds: [] },
      ],
    });
    const green = screen.getByRole('listitem', { name: 'Team Grün' });
    expect(within(green).getByText('Noch niemand in diesem Team.')).toBeTruthy();
    fireEvent.click(button('Team Grün entfernen'));
    expect(await applyHostCommand(game)).toMatchObject({ type: 'setTeams' });
    expect(screen.queryByRole('listitem', { name: 'Team Grün' })).toBeNull();

    // Shuffling and letting players pick are one click each.
    fireEvent.click(button('Teams auslosen'));
    expect(await applyHostCommand(game)).toEqual({ type: 'shuffleTeams' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Spieler wählen ihr Team selbst' }));
    expect(await applyHostCommand(game)).toEqual({ type: 'setTeamPick', open: true });
    expect(button('Spiel starten')).toHaveProperty('disabled', false);
  });

  it('lets the host drag players between teams', async () => {
    const game = scenario()
      .join('anna', 'ben', 'carl')
      .teams({ Rot: ['anna', 'carl'], Blau: ['ben'] });
    await openGame(game.hostView());

    const carl = within(screen.getByRole('listitem', { name: 'Rot' }))
      .getByText('carl')
      .closest('li')!;
    const blue = screen.getByRole('listitem', { name: 'Blau' });
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => data.set(type, value),
      getData: (type: string) => data.get(type) ?? '',
      get types() {
        return [...data.keys()];
      },
      effectAllowed: 'none',
      dropEffect: 'none',
    };
    fireEvent.dragStart(carl, { dataTransfer });
    fireEvent.dragOver(blue, { dataTransfer });
    fireEvent.drop(blue, { dataTransfer });
    const request = await nextRequest('game:cmd');
    expect(request.payload).toMatchObject({
      cmd: { type: 'assignTeam', playerId: 'carl', teamId: game.team('Blau') },
    });
  });

  it('starts a team game only with two teams that have players', async () => {
    const game = scenario()
      .join('anna', 'ben')
      .teams({ Rot: ['anna', 'ben'], Blau: [] });
    await openGame(game.hostView());
    expect(button('Spiel starten')).toHaveProperty('disabled', true);
    expect(
      screen.getByText('Für ein Teamspiel brauchen mindestens zwei Teams Spieler.'),
    ).toBeTruthy();
  });

  it('lets players pick their team once the host allows it', async () => {
    const game = scenario()
      .join('anna', 'ben')
      .teams({ Rot: ['anna'], Blau: ['ben'] });
    await openGame(game.playerView('ben'));
    expect(screen.getByText('Der Host teilt die Teams ein.')).toBeTruthy();
    expect(
      within(screen.getByRole('listitem', { name: 'Blau' })).getByText('Dein Team'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: /beitreten/ })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Spielmodus' })).toBeNull();

    game.host({ type: 'setTeamPick', open: true });
    await update(game.playerView('ben'));
    expect(screen.getByText('Such dir ein Team aus.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Blau beitreten' })).toBeNull();
    fireEvent.click(button('Rot beitreten'));
    const red = game.team('Rot');
    await expectCommand(
      { type: 'pickTeam', teamId: red },
      () => game.player('ben', { type: 'pickTeam', teamId: red }),
      () => game.playerView('ben'),
    );
    expect(
      within(screen.getByRole('listitem', { name: 'Rot' })).getByText('Dein Team'),
    ).toBeTruthy();
  });

  it('shows teams with their players and who answered for which team', async () => {
    const game = scenario()
      .join('anna', 'ben', 'carl', 'dora', 'emil')
      .teams({ Rot: ['anna', 'carl'], Blau: ['ben', 'dora'], Gelb: ['emil'] });
    game.start({ turn: game.team('Rot') });
    await openGame(game.playerView('dora'));

    const red = screen.getByRole('article', { name: 'Rot: 0, ist dran' });
    expect(within(red).getByText('anna')).toBeTruthy();
    expect(within(red).getByText('carl')).toBeTruthy();
    const blue = screen.getByRole('article', { name: 'Blau: 0' });
    expect(within(blue).getByText('(dein Team)')).toBeTruthy();

    game.open('r0c0q0').wrong();
    await update(game.playerView('dora'));
    const dialog = screen.getByRole('dialog', { name: '«C:r0c0» für 100' });
    expect(within(dialog).getByText('Rot: falsch (−50)')).toBeTruthy();
    game.buzz('dora');
    await update(game.playerView('dora'));
    expect(within(dialog).getByRole('status').textContent).toBe('dora hat für Blau gebuzzert');
    game.wrong();
    await update(game.playerView('dora'));
    expect(within(dialog).getByText('dora (Blau): falsch (−25)')).toBeTruthy();
  });

  it('names the players of the winning team in the finale', async () => {
    const game = scenario()
      .join('anna', 'ben', 'carl')
      .teams({ Rot: ['anna', 'carl'], Blau: ['ben'] });
    game
      .start({ turn: game.team('Rot') })
      .playRight('r0c0q0')
      .host({ type: 'showFinale' });
    await openGame(game.playerView('ben'));
    const finale = screen.getByRole('dialog', { name: 'Gewonnen hat' });
    expect(within(finale).getByText('Rot', { selector: 'p' })).toBeTruthy();
    expect(within(finale).getByText('anna, carl', { selector: 'p' })).toBeTruthy();
  });
});

describe('presentation', () => {
  const toolbar = () => screen.getByRole('toolbar', { name: 'Präsentation' });
  // The page's root: it marks a resting mouse.
  const root = () => toolbar().parentElement!;
  const address = `${window.location.host}/play/${CODE}`;

  afterEach(() => {
    vi.useRealTimers();
    for (const name of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) {
      Reflect.deleteProperty(document, name);
    }
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  });

  it('asks about the sound first, with the lobby behind it to share', async () => {
    const game = scenario().join('anna', 'ben');
    await openGame(game.playerView(null), { present: true });
    expect(document.title).toBe('Präsentation: Testquiz · Dinopardy!');

    const start = screen.getByRole('dialog', { name: 'Testquiz' });
    expect(within(start).getByText(/^Teile dieses Fenster im Discord-Stream/)).toBeTruthy();
    // The lobby waits behind the card, out of reach: the code and the address to type.
    const invite = screen.getByRole('region', { name: 'Mitspielen mit dem Code' });
    expect(invite.closest('[inert]')).not.toBeNull();
    expect(within(invite).getByText(CODE)).toBeTruthy();
    expect(within(invite).getByText(address)).toBeTruthy();
    expect(screen.getByText('Gleich geht’s los – der Host startet das Spiel.')).toBeTruthy();
    // Nothing to click on the stream: no way back, no sound control, no role.
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('slider', { name: 'Lautstärke' })).toBeNull();
    expect(screen.queryByText('Zuschauer')).toBeNull();
    expect(screen.queryByRole('toolbar')).toBeNull();

    fireEvent.click(button('Ohne Ton starten', start));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(invite.closest('[inert]')).toBeNull();
    expect(button('Ton', toolbar()).getAttribute('aria-pressed')).toBe('false');
    // Full screen only where the browser offers it.
    expect(within(toolbar()).queryByRole('button', { name: 'Vollbild' })).toBeNull();

    // Teams: whoever picks them.
    game.teams({ Rot: ['anna'], Blau: ['ben'] });
    await update(game.playerView(null));
    expect(screen.getByText('Der Host teilt die Teams ein.')).toBeTruthy();
    game.host({ type: 'setTeamPick', open: true });
    await update(game.playerView(null));
    expect(screen.getByText('Die Spieler wählen ihr Team selbst.')).toBeTruthy();
  });

  it('shows board and question without controls, and the answer only once revealed', async () => {
    const game = scenario().join('anna', 'ben').start({ turn: 'anna' });
    await openGame(game.playerView(null), { present: true });
    fireEvent.click(button('Ohne Ton starten'));
    // Quiz and round, and for those who come late how to join.
    expect(screen.getByText('«R:r0»')).toBeTruthy();
    expect(screen.getByText('Mitspielen').parentElement?.textContent).toBe(`Mitspielen${address}`);
    expect(screen.getByRole('region', { name: 'Spielbrett' })).toBeTruthy();
    expect(screen.getByRole('article', { name: 'anna: 0, ist dran' })).toBeTruthy();

    game.open('r0c0q0');
    await update(game.playerView(null));
    const dialog = screen.getByRole('dialog', { name: '«C:r0c0» für 100' });
    expect(within(dialog).getByText('«P:r0c0q0»')).toBeTruthy();
    expect(within(dialog).getByRole('status').textContent).toBe('anna ist dran');
    // No sound control, no buzzer.
    expect(within(dialog).queryByRole('button')).toBeNull();
    expect(document.body.textContent).not.toContain('«A:');

    game.reveal();
    await update(game.playerView(null));
    expect(within(dialog).getByLabelText('Antwort').textContent).toBe('«A:r0c0q0»');
  });

  it('plays sound only once started with it, switched with the button or the M key', async () => {
    const effects = vi.spyOn(SoundEffects.prototype, 'play');
    const quiz = buildQuiz({ media: true });
    const game = scenario({ quiz });
    game.session.media = fixtureMediaInfo(quiz);
    game.join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q1');
    await openGame(game.playerView(null), { present: true });
    const clip = document.querySelector<HTMLVideoElement>(
      'video[src="/m/vid-p-r0c0q1/main?s=sig"]',
    );
    if (!clip) throw new Error('no clip');
    expect(clip.volume).toBe(0);
    // A spectator's browser is nobody to wait for: it reports nothing to the host.
    await server(() => clip.dispatchEvent(new Event('canplaythrough')));
    expect(socket.has('game:cmd')).toBe(false);

    fireEvent.click(button('Mit Ton starten'));
    const sound = button('Ton', toolbar());
    expect(sound.getAttribute('aria-pressed')).toBe('true');
    expect(clip.volume).toBe(0.8);

    fireEvent.keyDown(document.body, { key: 'm' });
    expect(sound.getAttribute('aria-pressed')).toBe('false');
    expect(clip.volume).toBe(0);
    await server(() => socket.receive('game:fx', { gameId: GAME_ID, fx: [{ type: 'finale' }] }));
    expect(effects).not.toHaveBeenCalled();

    fireEvent.click(sound);
    expect(clip.volume).toBe(0.8);
    await server(() => socket.receive('game:fx', { gameId: GAME_ID, fx: [{ type: 'finale' }] }));
    expect(effects).toHaveBeenCalledWith('finale', 0.8, 0);
    // Keys with a modifier belong to the browser.
    fireEvent.keyDown(document.body, { key: 'm', ctrlKey: true });
    expect(clip.volume).toBe(0.8);
  });

  it('goes full screen with the button or the F key, where the browser offers it', async () => {
    let fullscreenElement: Element | null = null;
    const change = (element: Element | null) => {
      fullscreenElement = element;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    };
    const requestFullscreen = vi.fn(() => change(document.documentElement));
    const exitFullscreen = vi.fn(() => change(null));
    Object.defineProperties(document, {
      fullscreenEnabled: { configurable: true, value: true },
      fullscreenElement: { configurable: true, get: () => fullscreenElement },
      exitFullscreen: { configurable: true, value: exitFullscreen },
    });
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });

    await openGame(scenario().join('anna', 'ben').playerView(null), { present: true });
    // Not before the start.
    fireEvent.keyDown(document.body, { key: 'f' });
    expect(requestFullscreen).not.toHaveBeenCalled();

    fireEvent.click(button('Ohne Ton starten'));
    const fullscreen = button('Vollbild', toolbar());
    expect(fullscreen.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(fullscreen);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(fullscreen.getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(document.body, { key: 'F' });
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(fullscreen.getAttribute('aria-pressed')).toBe('false');
    // A key held down does not switch it back and forth.
    fireEvent.keyDown(document.body, { key: 'f', repeat: true });
    expect(requestFullscreen).toHaveBeenCalledTimes(1);

    // Refused (the browser wants a click): nothing changes.
    requestFullscreen.mockReturnValueOnce(Promise.reject(new TypeError('not allowed')));
    fireEvent.keyDown(document.body, { key: 'f' });
    await server(() => undefined);
    expect(fullscreen.getAttribute('aria-pressed')).toBe('false');
  });

  it('hides the cursor and the toolbar while the mouse rests', async () => {
    await openGame(scenario().join('anna', 'ben').playerView(null), { present: true });
    fireEvent.click(button('Ohne Ton starten'));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.pointerMove(window);
    expect(root().dataset.idle).toBeUndefined();
    act(() => {
      vi.advanceTimersByTime(IDLE_MS - 1);
    });
    expect(root().dataset.idle).toBeUndefined();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(root().dataset.idle).toBe('true');

    fireEvent.pointerMove(window);
    expect(root().dataset.idle).toBeUndefined();
  });

  it('shows the finale and the result without buttons', async () => {
    const game = winnerScenario();
    game.host({ type: 'showFinale' });
    await openGame(game.playerView(null), { present: true });
    fireEvent.click(button('Ohne Ton starten'));
    const finale = screen.getByRole('dialog', { name: 'Gewonnen hat' });
    expect(within(finale).getByText('anna', { selector: 'p' })).toBeTruthy();
    expect(within(finale).queryByRole('button')).toBeNull();

    game.end(true);
    await update(game.playerView(null));
    expect(screen.getByText('Gewonnen hat')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('explains a code without a game, without asking about the sound', async () => {
    renderRoute(`/play/${CODE}/present`);
    const join = await nextRequest('game:join');
    expect(join.payload).toEqual({ code: CODE, as: 'spectator' });
    await server(() => join.resolve({ ok: false, code: 'NOT_FOUND' }));
    expect(screen.getByRole('alert').textContent).toBe('Zu diesem Code gibt es kein Spiel.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('toolbar')).toBeNull();

    cleanup();
    renderRoute('/play/nope/present');
    expect(await screen.findByRole('heading', { name: /nicht gefunden/i })).toBeTruthy();
  });

  it('opens for hosts in a window of its own, which is not loaded again', async () => {
    const presentation = {
      location: { pathname: '/', href: 'about:blank' },
      focus: vi.fn(),
    };
    const open = vi.fn<typeof window.open>(() => presentation as unknown as Window);
    vi.stubGlobal('open', open);
    await openGame(scenario().join('anna', 'ben').hostView());
    const link = screen.getByRole('link', { name: 'Präsentation' });
    expect(link.getAttribute('href')).toBe(`/play/${CODE}/present`);
    expect(link.getAttribute('target')).toBe('dinopardy-present');

    // fireEvent says false when the page took over the click.
    expect(fireEvent.click(link)).toBe(false);
    expect(open).toHaveBeenCalledWith('', 'dinopardy-present', 'popup,width=1280,height=720');
    expect(presentation.location.href).toBe(`/play/${CODE}/present`);
    expect(presentation.focus).toHaveBeenCalledTimes(1);

    // Open already: only brought forward (loaded again, it would ask about the sound again).
    presentation.location = { pathname: `/play/${CODE}/present`, href: 'unchanged' };
    fireEvent.click(link);
    expect(presentation.location.href).toBe('unchanged');
    expect(presentation.focus).toHaveBeenCalledTimes(2);

    // No window (the browser refused it): the link opens the presentation by itself.
    open.mockReturnValueOnce(null);
    let followed = false;
    const follow = (event: Event) => {
      followed = !event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener('click', follow);
    fireEvent.click(link);
    document.removeEventListener('click', follow);
    expect(followed).toBe(true);
  });
});

/** Anna has answered a question right; Ben has not. */
function winnerScenario(): Scenario {
  return scenario().join('anna', 'ben').start({ turn: 'anna' }).playRight('r0c0q0');
}
