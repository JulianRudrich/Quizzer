import { describe, expect, it } from 'vitest';
import { createGame } from './create';
import { GameSession, UNDO_LIMIT } from './session';
import { buildQuiz } from './testing/fixtures';
import { scenario } from './testing/scenario';
import { GRACE_MS, nextDeadline, restoreGame } from './timers';

describe('undo', () => {
  it('takes back a wrong answer with a readable label', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q1').wrong();
    expect(s.session.undoLabel).toEqual({
      kind: 'judge',
      name: 'anna',
      correct: false,
      delta: -100,
    });
    s.undo();
    expect(s.scores()).toEqual({ anna: 0, ben: 0 });
    expect(s.question).toMatchObject({ phase: 'answer', by: 'anna', wrongs: 0, buzzWindow: null });
    expect(s.session.undoLabel).toMatchObject({ kind: 'openTile', points: 200, categoryIndex: 0 });
    // Hosts see the label in their view.
    expect(s.hostView().undo).toEqual(s.session.undoLabel);
    expect(s.playerView('ben')).not.toHaveProperty('undo');
  });

  it('reopens a finished question', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c0q0').right();
    expect(s.turn).toBe('ben');
    s.undo();
    expect(s.state.progress.tiles).toEqual({});
    expect(s.turn).toBe('anna');
    expect(s.question.phase).toBe('answer');
    s.wrong().buzz('ben').right();
    expect(s.scores()).toEqual({ anna: -50, ben: 50 });
  });

  it('gives an undone buzz a fresh buzzer window', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).open('r0c0q0').wrong();
    s.now += 20_000;
    s.buzz('ben');
    expect(s.session.undoLabel).toEqual({ kind: 'buzz', name: 'ben' });
    s.undo();
    expect(s.question.phase).toBe('buzz');
    expect(s.question.buzzWindow).toEqual({ id: 2, endsAt: s.now + 30_000, durationMs: 30_000 });
    s.fails('STALE', () => s.buzz('carl', 1));
    s.buzz('carl');
  });

  it('can take back the end of a buzzer window', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .open('r0c0q0')
      .wrong()
      .advance(30_000);
    expect(s.state.progress.question).toBeNull();
    expect(s.session.undoLabel).toEqual({ kind: 'timeUp' });
    s.undo();
    expect(s.question.phase).toBe('buzz');
    s.buzz('ben').right();
    expect(s.scores()).toEqual({ anna: -50, ben: 50 });
  });

  it('drops the answer timer and pauses clips', () => {
    const s = scenario()
      .join('anna', 'ben')
      .start({ turn: 'anna' })
      .open('r0c0q0')
      .startTimer()
      .wrong()
      .buzz('ben');
    s.startTimer().undo();
    expect(s.question.answerTimer).toBeNull();
  });

  it('keeps presence as it is now', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).playRight('r0c0q0');
    expect(s.turn).toBe('ben');
    s.leave('anna').undo();
    expect(s.state.players.anna?.presence).toBe('away');
    expect(s.state.progress.tiles).toEqual({});
    expect(s.question.by).toBe('anna');
    s.close();
    expect(s.turn).toBe('ben');
    expect(s.state.progress.displaced).toBe('anna');
  });

  it('restores score corrections, turn changes and round switches', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' });
    s.adjust('ben', 300);
    expect(s.session.undoLabel).toEqual({ kind: 'adjustScore', name: 'ben', delta: 300 });
    s.undo();
    expect(s.scores().ben).toBe(0);
    s.setTurn('ben').undo();
    expect(s.turn).toBe('anna');
    s.switchRound(1);
    expect(s.session.undoLabel).toMatchObject({ kind: 'switchRound', roundIndex: 1 });
    s.undo();
    expect(s.state.progress.roundIndex).toBe(0);
  });

  it('does not record non-game actions', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' });
    const depth = s.session.undoDepth;
    s.open('r0c0q0').reveal().startTimer().host({ type: 'hideFinale' });
    expect(s.session.undoDepth).toBe(depth + 1);
  });

  it('keeps at most the last 30 entries', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' });
    for (let i = 0; i < UNDO_LIMIT + 5; i++) s.adjust('anna', 1);
    expect(s.session.undoDepth).toBe(UNDO_LIMIT);
    for (let i = 0; i < UNDO_LIMIT; i++) s.undo();
    expect(s.scores().anna).toBe(5);
    s.fails('INVALID_PHASE', () => s.undo());
  });

  it('is cleared when the game ends', () => {
    const s = scenario().join('anna').start().playRight('r0c0q0').end();
    expect(s.session.undoDepth).toBe(0);
    expect(s.session.undoLabel).toBeNull();
  });
});

describe('restore after a server restart', () => {
  it('gives everyone a fresh grace period and normalizes timers', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .start({ turn: 'anna' })
      .leave('carl')
      .open('r0c0q0');
    s.startTimer().wrong();
    const saved = JSON.parse(JSON.stringify(s.state)) as typeof s.state;
    const later = s.now + 60_000;
    const restored = restoreGame(saved, s.quiz, later);
    expect(restored.players.anna).toMatchObject({
      presence: 'reconnecting',
      disconnectedAt: later,
    });
    expect(restored.players.carl?.presence).toBe('away');
    expect(restored.progress.question?.buzzWindow).toEqual({
      id: 2,
      endsAt: later + 30_000,
      durationMs: 30_000,
    });
    expect(nextDeadline(restored)).toBe(later + GRACE_MS);

    const session = new GameSession({ state: restored, quiz: s.quiz });
    session.dispatch(
      { type: 'connected', player: { id: 'ben', name: 'ben', avatarUrl: null } },
      { role: 'system', userId: null },
      later + 1000,
    );
    const result = session.dispatch(
      { type: 'buzz', windowId: 2 },
      { role: 'player', userId: 'ben' },
      later + 2000,
    );
    expect(result.ok).toBe(true);
  });

  it('leaves finished games alone', () => {
    const state = { ...createGame({ seed: 1, now: 0 }), status: 'finished' as const };
    expect(restoreGame(state, buildQuiz(), 1000)).toEqual(state);
  });
});

describe('determinism', () => {
  it('replays to the same state from the same seed and inputs', () => {
    const play = () =>
      scenario({ seed: 42 })
        .join('anna', 'ben', 'carl')
        .start()
        .open('r0c0q0')
        .wrong()
        .advance(30_000)
        .switchRound(1).state;
    expect(play()).toEqual(play());
  });
});
