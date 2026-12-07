import { describe, expect, it } from 'vitest';
import { playbackPosition } from './media';
import { buildQuiz, fixtureMediaInfo } from './testing/fixtures';
import { scenario } from './testing/scenario';
import { nextDeadline, PLAYBACK_LEAD_MS } from './timers';

// Media fixture: r0c0q0 has an audio prompt clip from 1 s to 6 s and a blur image in 3 steps;
// r0c0q1 a sound-only video without explicit end (30 s file); every answer has an audio clip.

function mediaGame() {
  const quiz = buildQuiz({ media: true });
  const s = scenario({ quiz });
  s.session.media = fixtureMediaInfo(quiz);
  return s.join('anna', 'ben').start({ turn: 'anna' });
}

describe('synchronized playback', () => {
  it('starts slightly in the future and ends on a server deadline', () => {
    const s = mediaGame().open('r0c0q0');
    expect(s.question.playback.prompt).toEqual({
      status: 'paused',
      posMs: 1000,
      anchorAt: null,
      endsAt: null,
      ended: false,
    });
    s.host({ type: 'media', slot: 'prompt', action: 'play' });
    const anchor = s.now + PLAYBACK_LEAD_MS;
    expect(s.question.playback.prompt).toMatchObject({
      status: 'playing',
      posMs: 1000,
      anchorAt: anchor,
      endsAt: anchor + 5000,
    });
    expect(nextDeadline(s.state)).toBe(anchor + 5000);
    s.advance(PLAYBACK_LEAD_MS + 5000);
    expect(s.question.playback.prompt).toEqual({
      status: 'paused',
      posMs: 6000,
      anchorAt: null,
      endsAt: null,
      ended: true,
    });
  });

  it('pauses at the current position and resumes from there', () => {
    const s = mediaGame().open('r0c0q0').host({ type: 'media', slot: 'prompt', action: 'play' });
    s.now += PLAYBACK_LEAD_MS + 2000;
    expect(playbackPosition(s.question.playback.prompt!, s.now)).toBe(3000);
    s.host({ type: 'media', slot: 'prompt', action: 'pause' });
    expect(s.question.playback.prompt).toMatchObject({
      status: 'paused',
      posMs: 3000,
      endsAt: null,
    });
    s.host({ type: 'media', slot: 'prompt', action: 'play' });
    expect(s.question.playback.prompt?.endsAt).toBe(s.now + PLAYBACK_LEAD_MS + 3000);
  });

  it('restarts from the clip start after the end and clamps seeks', () => {
    const s = mediaGame()
      .open('r0c0q0')
      .host({ type: 'media', slot: 'prompt', action: 'play' })
      .advance(10_000);
    s.host({ type: 'media', slot: 'prompt', action: 'play' });
    expect(s.question.playback.prompt?.posMs).toBe(1000);
    s.host({ type: 'media', slot: 'prompt', action: 'seek', posMs: 99_999 });
    expect(s.question.playback.prompt?.posMs).toBe(6000);
    s.host({ type: 'media', slot: 'prompt', action: 'seek', posMs: 0 });
    expect(s.question.playback.prompt?.posMs).toBe(1000);
    s.fails('INVALID_PAYLOAD', () => s.host({ type: 'media', slot: 'prompt', action: 'seek' }));
    s.host({ type: 'media', slot: 'prompt', action: 'restart' });
    expect(s.question.playback.prompt).toMatchObject({ status: 'playing', posMs: 1000 });
  });

  it('uses the file duration when the clip has no end', () => {
    const s = mediaGame().open('r0c0q1').host({ type: 'media', slot: 'prompt', action: 'play' });
    expect(s.question.playback.prompt?.endsAt).toBe(s.now + PLAYBACK_LEAD_MS + 30_000);
  });

  it('controls the answer clip only after the reveal', () => {
    const s = mediaGame().open('r0c0q0');
    s.fails('INVALID_PHASE', () => s.host({ type: 'media', slot: 'answer', action: 'play' }));
    s.reveal().host({ type: 'media', slot: 'answer', action: 'play' });
    expect(s.question.playback.answer?.status).toBe('playing');
  });

  it('refuses media commands without a clip', () => {
    scenario()
      .join('anna')
      .start()
      .open('r0c0q0')
      .fails('NOT_FOUND', (s) => s.host({ type: 'media', slot: 'prompt', action: 'play' }));
  });

  it('pauses on undo', () => {
    const s = mediaGame()
      .open('r0c0q0')
      .host({ type: 'media', slot: 'prompt', action: 'play' })
      .wrong()
      .undo();
    expect(s.question.playback.prompt).toMatchObject({
      status: 'paused',
      anchorAt: null,
      endsAt: null,
    });
  });
});

describe('clip readiness', () => {
  type Ready = { slot: 'prompt' | 'answer'; ready?: boolean; openedAt?: number };
  const report = (s: ReturnType<typeof mediaGame>, playerId: string, options: Ready) =>
    s.player(playerId, {
      type: 'mediaReady',
      openedAt: options.openedAt ?? s.question.openedAt,
      slot: options.slot,
      ready: options.ready ?? true,
    });

  it('shows hosts which players have loaded the clips', () => {
    const s = mediaGame().open('r0c0q0');
    expect(s.playerView('anna').question?.openedAt).toBe(s.question.openedAt);
    expect(s.hostView().question?.ready).toEqual({ prompt: [], answer: [] });
    report(s, 'anna', { slot: 'prompt' });
    report(s, 'ben', { slot: 'prompt' });
    expect(s.hostView().question?.ready.prompt).toEqual(['anna', 'ben']);
    // The same report again changes nothing.
    report(s, 'ben', { slot: 'prompt' });
    expect(s.lastResult).toMatchObject({ ok: true, changed: false });
    report(s, 'ben', { slot: 'prompt', ready: false });
    expect(s.hostView().question?.ready.prompt).toEqual(['anna']);

    // The answer's clip only exists for the players after the reveal.
    s.fails('INVALID_PHASE', () => report(s, 'anna', { slot: 'answer' }));
    report(s.reveal(), 'anna', { slot: 'answer' });
    expect(s.hostView().question?.ready).toEqual({ prompt: ['anna'], answer: ['anna'] });
  });

  it('counts reports only for the opening they name, until the player disconnects', () => {
    const s = mediaGame().open('r0c0q0');
    const first = s.question.openedAt;
    report(s, 'anna', { slot: 'prompt' });
    // Closed without a wrong answer and opened again: a new opening.
    s.close();
    s.now += 1000;
    s.open('r0c0q0');
    expect(s.hostView().question?.ready.prompt).toEqual([]);
    s.fails('STALE', () => report(s, 'anna', { slot: 'prompt', openedAt: first }));
    report(s, 'anna', { slot: 'prompt' });
    // Undo keeps reports: they describe the browsers, not the course of the game.
    s.wrong().undo();
    expect(s.hostView().question?.ready.prompt).toEqual(['anna']);
    s.disconnect('anna');
    expect(s.hostView().question?.ready.prompt).toEqual([]);
  });

  it('refuses reports without an open question and from non-players', () => {
    const s = mediaGame();
    s.fails('INVALID_PHASE', () =>
      s.player('anna', { type: 'mediaReady', openedAt: 0, slot: 'prompt', ready: true }),
    );
    s.open('r0c0q0');
    s.fails('FORBIDDEN', () => report(s, 'zoe', { slot: 'prompt' }));
  });
});

describe('step-by-step image reveal', () => {
  it('moves through the steps and shows the full image on reveal', () => {
    const s = mediaGame().open('r0c0q0');
    expect(s.question.imageStep).toBe(0);
    s.host({ type: 'setImageStep', step: 2 });
    expect(s.question.imageStep).toBe(2);
    s.fails('INVALID_PAYLOAD', () => s.host({ type: 'setImageStep', step: 4 }));
    s.reveal();
    expect(s.question.imageStep).toBe(3);
  });

  it('is not available for plain images', () => {
    mediaGame()
      .open('r0c0q1')
      .fails('INVALID_PHASE', (s) => s.host({ type: 'setImageStep', step: 1 }));
  });
});
