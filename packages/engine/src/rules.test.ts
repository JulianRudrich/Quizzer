import { PLAYER_COLORS } from '@quizzer/shared';
import { describe, expect, it } from 'vitest';
import { roundPoints } from './scoring';
import { buildQuiz } from './testing/fixtures';
import { scenario } from './testing/scenario';
import { GRACE_MS } from './timers';

// Default fixture: round 0 rows [100, 200], round 1 rows [200, 400], 2 categories each.

describe('lobby and start', () => {
  it('seats players in join order with the palette colors', () => {
    const s = scenario().join('anna', 'ben', 'carl');
    expect(s.state.seatOrder).toEqual(['anna', 'ben', 'carl']);
    expect(Object.values(s.state.players).map((p) => p.color)).toEqual(PLAYER_COLORS.slice(0, 3));
    expect(s.state.status).toBe('lobby');
  });

  it('needs at least one player to start', () => {
    scenario().fails('NOT_ENOUGH_PLAYERS', (s) => s.start());
  });

  it('draws the start player at random, reproducibly per seed', () => {
    const starts = new Set<string | null>();
    for (let seed = 1; seed <= 12; seed++) {
      const first = scenario({ seed }).join('anna', 'ben', 'carl').start().turn;
      const again = scenario({ seed }).join('anna', 'ben', 'carl').start().turn;
      expect(again).toBe(first);
      starts.add(first);
    }
    expect(starts.size).toBeGreaterThan(1);
    for (const start of starts) expect(['anna', 'ben', 'carl']).toContain(start);
  });

  it('refuses players beyond the quiz limit', () => {
    const quiz = buildQuiz({ settings: { maxPlayers: 2 } });
    scenario({ quiz })
      .join('anna', 'ben')
      .fails('GAME_FULL', (s) => s.join('carl'));
  });

  it('lets latecomers join a running game with 0 points', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .playRight('r0c0q0')
      .join('carl');
    expect(s.state.seatOrder).toEqual(['anna', 'ben', 'carl']);
    expect(s.scores()).toEqual({ anna: 100, ben: 0, carl: 0 });
  });

  it('checks roles', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' });
    s.fails('FORBIDDEN', () => s.player('anna', { type: 'openTile', questionId: 'r0c0q0' }));
    s.fails('FORBIDDEN', () => s.host({ type: 'buzz', windowId: 1 } as never));
    s.fails('FORBIDDEN', () => s.player('anna', { type: 'tick' }));
    s.fails('FORBIDDEN', () => s.player('mallory', { type: 'setCam', on: true }));
  });

  it('rejects unknown inputs', () => {
    scenario().fails('INVALID_PAYLOAD', (s) => s.host({ type: 'hack' } as never));
    scenario().fails('INVALID_PAYLOAD', (s) => s.host({ type: 'toString' } as never));
    scenario().fails('INVALID_PAYLOAD', (s) => s.host({ type: '__proto__' } as never));
  });
});

describe('scoring (rules of the original)', () => {
  it('awards the full points for a correct answer on your own turn', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q1').right();
    expect(s.scores()).toEqual({ anna: 200, ben: 0 });
    expect(s.fx).toContainEqual({
      type: 'judged',
      contestantId: 'anna',
      correct: true,
      delta: 200,
    });
    expect(s.state.progress.tiles).toHaveProperty('r0c0q1');
  });

  it('takes half the points for a wrong answer and opens the buzzer', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q1').wrong();
    expect(s.scores()).toEqual({ anna: -100, ben: 0 });
    expect(s.question.phase).toBe('buzz');
    expect(s.question.by).toBeNull();
    expect(s.question.buzzWindow).toEqual({ id: 1, endsAt: s.now + 30_000, durationMs: 30_000 });
  });

  it('gives half the points after a buzz and takes a quarter for a wrong buzz', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .open('r0c0q1')
      .wrong()
      .buzz('ben')
      .wrong()
      .buzz('carl')
      .right();
    expect(s.scores()).toEqual({ anna: -100, ben: -50, carl: 100 });
    expect(
      s.state.progress.attempts.map((a) => [a.contestantId, a.kind, a.correct, a.delta]),
    ).toEqual([
      ['anna', 'turn', false, -100],
      ['ben', 'buzz', false, -50],
      ['carl', 'buzz', true, 100],
    ]);
  });

  it('rounds half away from zero', () => {
    expect(roundPoints(62.5)).toBe(63);
    expect(roundPoints(-62.5)).toBe(-63);
    expect(roundPoints(700 * 0.35)).toBe(245);
    expect(roundPoints(-0.2)).toBe(0);
    const quiz = buildQuiz({ rounds: [{ categories: 1, rowPoints: [250] }] });
    const s = scenario({ quiz })
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .open('r0c0q0')
      .wrong()
      .buzz('ben')
      .wrong();
    expect(s.scores()).toEqual({ anna: -125, ben: -63 });
  });

  it('uses the scoring factors of the quiz', () => {
    const quiz = buildQuiz({ settings: { scoring: { wrong: 0, buzzCorrect: 1 } } });
    const s = scenario({ quiz })
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .open('r0c0q1')
      .wrong()
      .buzz('ben')
      .right();
    expect(s.scores()).toEqual({ anna: 0, ben: 200 });
  });

  it('keeps manual score corrections', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .adjust('ben', 150)
      .adjust('ben', -50);
    expect(s.scores()).toEqual({ anna: 0, ben: 100 });
    s.fails('NOT_FOUND', () => s.adjust('nobody', 10));
  });
});

describe('buzzer', () => {
  const opened = () =>
    scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).open('r0c0q0').wrong();

  it('lets the first buzz win', () => {
    const s = opened().buzz('carl');
    expect(s.question).toMatchObject({
      phase: 'taken',
      by: 'carl',
      buzzedBy: 'carl',
      buzzWindow: null,
    });
    expect(s.question.attempted).toEqual(['anna', 'carl']);
    expect(s.fx).toEqual([{ type: 'buzzWon', playerId: 'carl', contestantId: 'carl' }]);
    s.fails('INVALID_PHASE', () => s.buzz('ben', 1));
  });

  it('rejects buzzes for an old window', () => {
    const s = opened().buzz('ben').wrong();
    expect(s.question.buzzWindow?.id).toBe(2);
    s.fails('STALE', () => s.buzz('carl', 1));
    s.buzz('carl', 2);
  });

  it('rejects buzzes that arrive after the window closed', () => {
    const s = opened();
    s.now += 30_000;
    s.fails('STALE', () => s.buzz('ben'));
  });

  it('does not let a contestant try twice', () => {
    opened().fails('INVALID_PHASE', (s) => s.buzz('anna'));
  });

  it('ends the question when the window runs out', () => {
    const s = opened().advance(29_999);
    expect(s.question.phase).toBe('buzz');
    s.advance(1);
    expect(s.state.progress.question).toBeNull();
    expect(s.state.progress.tiles).toHaveProperty('r0c0q0');
    expect(s.fx).toContainEqual({ type: 'timeUp', kind: 'buzz' });
    expect(s.scores()).toEqual({ anna: -50, ben: 0, carl: 0 });
  });

  it('can be skipped by the host', () => {
    const s = opened().skip();
    expect(s.state.progress.question).toBeNull();
    expect(s.state.progress.tiles).toHaveProperty('r0c0q0');
  });

  it('ends the question once everybody has tried', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .open('r0c0q0')
      .wrong()
      .buzz('ben')
      .wrong();
    expect(s.state.progress.question).toBeNull();
    expect(s.state.progress.tiles).toHaveProperty('r0c0q0');
  });

  it('is skipped when disabled in the quiz', () => {
    const quiz = buildQuiz({ settings: { buzzer: { enabled: false } } });
    const s = scenario({ quiz }).join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0').wrong();
    expect(s.state.progress.question).toBeNull();
  });

  it('only counts present contestants as remaining', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .leave('ben')
      .open('r0c0q0')
      .wrong();
    expect(s.state.progress.question).toBeNull();
  });

  it('still counts a player who is reconnecting', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .disconnect('ben')
      .open('r0c0q0')
      .wrong();
    expect(s.question.phase).toBe('buzz');
    s.reconnect('ben').buzz('ben');
    expect(s.question.by).toBe('ben');
  });

  it('cannot be used by players who are gone or kicked', () => {
    const s = opened().kick('carl');
    s.fails('FORBIDDEN', () => s.buzz('carl'));
  });
});

describe('answer timer', () => {
  const opened = () => scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0');

  it('only marks the time as up; the host confirms with wrong', () => {
    const s = opened().startTimer();
    expect(s.question.answerTimer).toEqual({
      endsAt: s.now + 30_000,
      durationMs: 30_000,
      expired: false,
    });
    s.advance(30_000);
    expect(s.question.answerTimer?.expired).toBe(true);
    expect(s.question.phase).toBe('answer');
    expect(s.fx).toEqual([{ type: 'timeUp', kind: 'answer' }]);
    s.wrong();
    expect(s.question.answerTimer).toBeNull();
    expect(s.question.phase).toBe('buzz');
  });

  it('runs once per phase and not during the buzzer', () => {
    const s = opened().startTimer();
    s.fails('INVALID_PHASE', () => s.startTimer());
    s.wrong();
    s.fails('INVALID_PHASE', () => s.startTimer());
    s.buzz('ben').startTimer();
    expect(s.question.answerTimer?.expired).toBe(false);
  });

  it('is unavailable when the quiz turns it off', () => {
    const quiz = buildQuiz({ settings: { answerTimerSec: 0 } });
    scenario({ quiz })
      .join('anna')
      .start()
      .open('r0c0q0')
      .fails('INVALID_PHASE', (s) => s.startTimer());
  });
});

describe('closing a question', () => {
  it('keeps the tile and the turn when nobody answered wrong', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0').close();
    expect(s.state.progress.question).toBeNull();
    expect(s.state.progress.tiles).toEqual({});
    expect(s.turn).toBe('anna');
    expect(s.state.progress.participants).toEqual([]);
    s.open('r0c0q0');
  });

  it('ends the question after a wrong answer', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0').wrong().close();
    expect(s.state.progress.tiles).toHaveProperty('r0c0q0');
    expect(s.turn).toBe('ben');
  });
});

describe('turn order', () => {
  it('goes strictly round robin in seat order', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'ben' });
    const turns = [s.turn];
    for (const id of ['r0c0q0', 'r0c0q1', 'r0c1q0']) turns.push(s.playRight(id).turn);
    expect(turns).toEqual(['ben', 'carl', 'anna', 'ben']);
  });

  it('moves on from the picker, not from whoever answered', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .open('r0c0q0')
      .wrong()
      .buzz('carl')
      .right();
    expect(s.turn).toBe('ben');
  });

  it('lets whoever answers correctly pick next with the correctPicks rule', () => {
    const quiz = buildQuiz({ settings: { turnRule: 'correctPicks' } });
    const s = scenario({ quiz }).join('anna', 'ben', 'carl').start({ turn: 'anna' });
    s.open('r0c0q0').wrong().buzz('carl').right();
    expect(s.turn).toBe('carl');
    s.open('r0c0q1').wrong().skip();
    expect(s.turn).toBe('carl');
  });

  it('opens tiles only in the current round, once', () => {
    const s = scenario().join('anna').start().playRight('r0c0q0');
    s.fails('INVALID_PHASE', () => s.open('r0c0q0'));
    s.fails('INVALID_PHASE', () => s.open('r1c0q0'));
    s.fails('NOT_FOUND', () => s.open('nope'));
    s.open('r0c1q0');
    s.fails('INVALID_PHASE', () => s.open('r0c1q1'));
  });

  it('switches rounds keeping the scores and drawing a new start player', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .playRight('r0c0q0')
      .switchRound(1);
    expect(s.state.progress).toMatchObject({ roundIndex: 1, roundAnswered: 0, displaced: null });
    expect(['anna', 'ben', 'carl']).toContain(s.turn);
    expect(s.scores().anna).toBe(100);
    s.playRight('r1c0q1');
    expect(Object.keys(s.state.progress.tiles)).toEqual(['r0c0q0', 'r1c0q1']);
    s.fails('NOT_FOUND', () => s.switchRound(2));
  });

  it('does not switch rounds during a question', () => {
    scenario()
      .join('anna')
      .start()
      .open('r0c0q0')
      .fails('INVALID_PHASE', (s) => s.switchRound(1));
  });

  it('lets the host hand the turn to a present contestant', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).setTurn('carl');
    expect(s.turn).toBe('carl');
    s.leave('ben');
    s.fails('INVALID_PHASE', () => s.setTurn('ben'));
    s.fails('NOT_FOUND', () => s.setTurn('nobody'));
    s.open('r0c0q0');
    s.fails('INVALID_PHASE', () => s.setTurn('anna'));
  });
});

describe('presence', () => {
  it('moves the turn only after the grace period', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).playRight('r0c0q0');
    expect(s.turn).toBe('ben');
    s.disconnect('ben').advance(GRACE_MS - 1);
    expect(s.turn).toBe('ben');
    expect(s.state.players.ben?.presence).toBe('reconnecting');
    s.advance(1);
    expect(s.state.players.ben?.presence).toBe('away');
    expect(s.turn).toBe('carl');
    expect(s.state.progress.displaced).toBe('ben');
  });

  it('gives the turn back if the displaced player returns before the next question ends', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .playRight('r0c0q0')
      .leave('ben');
    expect(s.turn).toBe('carl');
    s.open('r0c0q1').close().reconnect('ben');
    expect(s.turn).toBe('ben');
    expect(s.state.progress.displaced).toBeNull();
  });

  it('does not give the turn back once another question has ended', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .playRight('r0c0q0')
      .leave('ben')
      .playRight('r0c0q1')
      .reconnect('ben');
    expect(s.turn).toBe('anna');
  });

  it('does not touch the turn while a question is open', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0').leave('anna');
    expect(s.turn).toBe('anna');
    expect(s.question.by).toBe('anna');
    s.right();
    expect(s.scores().anna).toBe(100);
    expect(s.turn).toBe('ben');
  });

  it('clears the turn when everybody is gone and resumes after the absent turn holder', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).playRight('r0c0q0');
    s.disconnect('anna').disconnect('ben').disconnect('carl').advance(GRACE_MS);
    expect(s.turn).toBeNull();
    s.reconnect('carl');
    expect(s.turn).toBe('carl');
    s.reconnect('ben');
    expect(s.turn).toBe('ben');
  });

  it('draws the replacement at random while no question of the round has ended', () => {
    const s = scenario({ seed: 7 })
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .leave('anna');
    expect(['ben', 'carl']).toContain(s.turn);
    expect(s.state.progress.displaced).toBe('anna');
  });

  it('counts only present players as participants', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .leave('carl')
      .playRight('r0c0q0');
    expect(s.state.progress.participants).toEqual(['anna', 'ben']);
  });

  it('removes kicked players for good', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).playRight('r0c0q0');
    expect(s.turn).toBe('ben');
    s.kick('ben');
    expect(s.fx).toEqual([{ type: 'kicked', playerId: 'ben' }]);
    expect(s.state.seatOrder).toEqual(['anna', 'carl']);
    expect(s.turn).toBe('anna');
    s.fails('FORBIDDEN', () => s.reconnect('ben'));
    s.fails('NOT_FOUND', () => s.kick('ben'));
    expect(Object.keys(s.scores())).toEqual(['anna', 'carl']);
  });

  it('frees a seat when someone is kicked', () => {
    const quiz = buildQuiz({ settings: { maxPlayers: 2 } });
    const s = scenario({ quiz }).join('anna', 'ben').kick('ben').join('carl');
    expect(s.state.seatOrder).toEqual(['anna', 'carl']);
  });
});

describe('finale and end of game', () => {
  const playAll = (s: ReturnType<typeof scenario>, round: number) => {
    for (const c of [0, 1]) for (const q of [0, 1]) s.playRight(`r${round}c${c}q${q}`);
    return s;
  };

  it('starts automatically once every tile of every round is used', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' });
    playAll(s, 0);
    expect(s.state.progress.finale).toBeNull();
    s.switchRound(1).setTurn('anna');
    for (const id of ['r1c0q0', 'r1c0q1', 'r1c1q0']) s.playRight(id);
    expect(s.turn).toBe('ben');
    s.open('r1c1q1').wrong().buzz('anna').right();
    expect(s.state.progress.finale).toEqual({ shownAt: s.now });
    expect(s.fx).toContainEqual({ type: 'finale' });
    const view = s.playerView('anna');
    expect(
      view.finale?.standings.map((row) => [row.contestantId, row.score, row.rank, row.winner]),
    ).toEqual([
      ['anna', 800, 1, true],
      ['ben', 600, 2, false],
    ]);
  });

  it('has no winner with a single contestant or without positive points', () => {
    const solo = scenario().join('anna').start().playRight('r0c0q0').host({ type: 'showFinale' });
    expect(solo.playerView('anna').finale?.standings[0]?.winner).toBe(false);
    const negative = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .open('r0c0q0')
      .wrong()
      .skip();
    negative.host({ type: 'showFinale' });
    expect(negative.playerView(null).finale?.standings.some((row) => row.winner)).toBe(false);
  });

  it('crowns everybody with the best score on a tie', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' });
    s.playRight('r0c0q0').playRight('r0c1q0').host({ type: 'showFinale' });
    const standings = s.playerView(null).finale?.standings ?? [];
    expect(standings.map((row) => [row.contestantId, row.score, row.rank, row.winner])).toEqual([
      ['anna', 100, 1, true],
      ['ben', 100, 1, true],
      ['carl', 0, 3, false],
    ]);
  });

  it('ranks only participants once a question has ended', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .playRight('r0c0q0')
      .join('carl');
    s.host({ type: 'showFinale' });
    expect(s.playerView(null).finale?.standings.map((row) => row.contestantId)).toEqual([
      'anna',
      'ben',
    ]);
    s.host({ type: 'hideFinale' });
    expect(s.state.progress.finale).toBeNull();
  });

  it('records a finished game', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).playRight('r0c0q0').end(true);
    expect(s.state).toMatchObject({ status: 'finished', recorded: true, endedAt: s.now });
    expect(s.fx).toEqual([{ type: 'gameEnded', status: 'finished', recorded: true }]);
    expect(s.playerView('anna').result?.standings[0]?.contestantId).toBe('anna');
    s.fails('INVALID_PHASE', () => s.open('r0c0q1'));
    s.fails('INVALID_PHASE', () => s.join('carl'));
    expect(s.send({ type: 'tick' }, { role: 'system', userId: null })).toMatchObject({
      ok: true,
      changed: false,
    });
  });

  it('aborts a game without a finished question and never records it', () => {
    const s = scenario().join('anna').start().open('r0c0q0').end(true);
    expect(s.state).toMatchObject({ status: 'aborted', recorded: false });
    expect(scenario().join('anna').end(true).state.status).toBe('aborted');
  });

  it('counts an open question with a wrong answer when the game ends', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .open('r0c0q0')
      .wrong()
      .end(false);
    expect(s.state).toMatchObject({ status: 'finished', recorded: false });
    expect(s.state.progress.tiles).toHaveProperty('r0c0q0');
  });
});
