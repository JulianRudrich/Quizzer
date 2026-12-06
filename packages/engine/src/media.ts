import type { HostCommand } from '@quizzer/shared';
import { NOOP, type Handler } from './handler';
import { clipBounds, locateQuestion, sideOf } from './quiz';
import { PLAYBACK_LEAD_MS } from './timers';
import type { Playback } from './types';

export function pausedPlayback(posMs: number): Playback {
  return { status: 'paused', posMs, anchorAt: null, endsAt: null, ended: false };
}

/** Position in the file at `now`, in ms. */
export function playbackPosition(playback: Playback, now: number): number {
  if (playback.status !== 'playing' || playback.anchorAt === null) return playback.posMs;
  const position = playback.posMs + Math.max(0, now - playback.anchorAt);
  return playback.endsAt === null
    ? position
    : Math.min(position, playback.posMs + (playback.endsAt - playback.anchorAt));
}

/** Called when the clip end deadline passes. */
export function endPlayback(playback: Playback): void {
  if (playback.anchorAt !== null && playback.endsAt !== null) {
    playback.posMs += playback.endsAt - playback.anchorAt;
  }
  playback.status = 'paused';
  playback.anchorAt = null;
  playback.endsAt = null;
  playback.ended = true;
}

export const controlMedia: Handler<Extract<HostCommand, { type: 'media' }>> = (
  state,
  input,
  ctx,
) => {
  const question = state.progress.question;
  if (state.status !== 'running' || !question) return 'INVALID_PHASE';
  if (input.slot === 'answer' && !question.revealed) return 'INVALID_PHASE';
  const location = locateQuestion(ctx.quiz, question.questionId);
  const clip = location ? sideOf(location.question, input.slot).clip : undefined;
  if (!clip) return 'NOT_FOUND';

  const { startMs, endMs } = clipBounds(clip, ctx.media);
  const playback = question.playback[input.slot] ?? pausedPlayback(startMs);
  question.playback[input.slot] = playback;
  const start = () => {
    playback.status = 'playing';
    playback.anchorAt = ctx.now + PLAYBACK_LEAD_MS;
    playback.ended = false;
  };

  switch (input.action) {
    case 'play':
      if (playback.status === 'playing') return NOOP;
      if (playback.ended || (endMs !== null && playback.posMs >= endMs)) playback.posMs = startMs;
      start();
      break;
    case 'pause':
      if (playback.status !== 'playing') return NOOP;
      playback.posMs = playbackPosition(playback, ctx.now);
      playback.status = 'paused';
      playback.anchorAt = null;
      playback.endsAt = null;
      return undefined;
    case 'restart':
      playback.posMs = startMs;
      start();
      break;
    case 'seek': {
      if (input.posMs === undefined) return 'INVALID_PAYLOAD';
      playback.posMs = Math.min(Math.max(input.posMs, startMs), endMs ?? Number.MAX_SAFE_INTEGER);
      playback.ended = false;
      if (playback.status === 'playing') start();
      break;
    }
  }
  playback.endsAt =
    playback.status === 'playing' && playback.anchorAt !== null && endMs !== null
      ? playback.anchorAt + Math.max(0, endMs - playback.posMs)
      : null;
  return undefined;
};
