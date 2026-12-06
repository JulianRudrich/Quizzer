import type { QuizDoc } from '@quizzer/shared';
import type { BuzzWindow, GameState, MediaSlot } from './types';

/** A dropped player still counts as present for this long. */
export const GRACE_MS = 15_000;

/** Playback starts this far in the future so that every client can start at the same moment. */
export const PLAYBACK_LEAD_MS = 300;

export const MEDIA_SLOTS: readonly MediaSlot[] = ['prompt', 'answer'];

export type Deadline =
  | { kind: 'answerTimer'; at: number }
  | { kind: 'buzzWindow'; at: number }
  | { kind: 'playback'; at: number; slot: MediaSlot }
  | { kind: 'grace'; at: number; playerId: string };

export function pendingDeadlines(state: GameState): Deadline[] {
  const result: Deadline[] = [];
  const question = state.progress.question;
  if (state.status === 'running' && question) {
    if (question.answerTimer && !question.answerTimer.expired) {
      result.push({ kind: 'answerTimer', at: question.answerTimer.endsAt });
    }
    if (question.buzzWindow) result.push({ kind: 'buzzWindow', at: question.buzzWindow.endsAt });
    for (const slot of MEDIA_SLOTS) {
      const playback = question.playback[slot];
      if (playback?.status === 'playing' && playback.endsAt !== null) {
        result.push({ kind: 'playback', at: playback.endsAt, slot });
      }
    }
  }
  if (state.status === 'lobby' || state.status === 'running') {
    for (const player of Object.values(state.players)) {
      if (!player.kicked && player.presence === 'reconnecting' && player.disconnectedAt !== null) {
        result.push({ kind: 'grace', at: player.disconnectedAt + GRACE_MS, playerId: player.id });
      }
    }
  }
  return result;
}

export function earliestDeadline(state: GameState): Deadline | null {
  let earliest: Deadline | null = null;
  for (const deadline of pendingDeadlines(state)) {
    if (earliest === null || deadline.at < earliest.at) earliest = deadline;
  }
  return earliest;
}

/**
 * When the room has to send the next `tick`: the earliest answer timer, buzzer window, clip end
 * or grace period. The room keeps exactly one timeout for it.
 */
export function nextDeadline(state: GameState): number | null {
  return earliestDeadline(state)?.at ?? null;
}

export function openBuzzWindow(state: GameState, quiz: QuizDoc, now: number): BuzzWindow {
  state.seq += 1;
  const durationMs = quiz.settings.buzzer.windowSec * 1000;
  return { id: state.seq, endsAt: now + durationMs, durationMs };
}

/**
 * After undo or a server restart, running timers no longer match reality: the answer timer is
 * dropped, an open buzzer gets a fresh window and clips are paused.
 */
export function normalizeQuestionTimers(state: GameState, quiz: QuizDoc, now: number): void {
  const question = state.progress.question;
  if (!question) return;
  question.answerTimer = null;
  question.buzzWindow = question.phase === 'buzz' ? openBuzzWindow(state, quiz, now) : null;
  for (const slot of MEDIA_SLOTS) {
    const playback = question.playback[slot];
    if (playback?.status === 'playing') {
      playback.status = 'paused';
      playback.anchorAt = null;
      playback.endsAt = null;
    }
  }
}

/**
 * Prepares a persisted state after a server restart: nobody is connected yet, so every player
 * gets a fresh grace period to reconnect.
 */
export function restoreGame(saved: GameState, quiz: QuizDoc, now: number): GameState {
  const state = structuredClone(saved);
  if (state.status !== 'lobby' && state.status !== 'running') return state;
  for (const player of Object.values(state.players)) {
    if (!player.kicked && player.presence !== 'away') {
      player.presence = 'reconnecting';
      player.disconnectedAt = now;
    }
  }
  normalizeQuestionTimers(state, quiz, now);
  return state;
}
