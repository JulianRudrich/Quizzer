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
