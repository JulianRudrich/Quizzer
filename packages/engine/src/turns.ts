import type { QuizDoc } from '@quizzer/shared';
import {
  contestantExists,
  contestantIds,
  isContestantPresent,
  presentContestants,
} from './contestants';
import { randomItem } from './rng';
import type { GameState } from './types';

/**
 * Next present contestant after `from` in turn order (wrapping around), like `pickAfter` in the
 * original. Falls back to `from` itself if nobody else is present, or null if nobody is.
 */
export function pickAfter(state: GameState, from: string | null): string | null {
  const order = contestantIds(state);
  const present = new Set(presentContestants(state));
  if (present.size === 0) return null;
  const pos = from === null ? -1 : order.indexOf(from);
  for (let k = 1; k <= order.length; k++) {
    const candidate = order[(pos + k) % order.length];
    if (candidate !== undefined && candidate !== from && present.has(candidate)) return candidate;
  }
  return from !== null && present.has(from) ? from : null;
}

/**
 * Fixes the turn after presence or roster changes. Never runs while a question is open
 * (the original could redraw the start player then). Rules:
 * - the displaced turn holder is back → the turn returns to them;
 * - the turn holder is present → nothing to do;
 * - nobody is present → no turn, but remember who had it;
 * - otherwise the turn moves on: drawn at random while no question of the round has been
 *   finished, else to the next contestant in turn order.
 */
export function reconcile(state: GameState): void {
  if (state.status !== 'running') return;
  const progress = state.progress;
  if (progress.question) return;

  const present = presentContestants(state);
  if (progress.displaced !== null && present.includes(progress.displaced)) {
    progress.turn = progress.displaced;
    progress.displaced = null;
    return;
  }
  if (progress.turn !== null && present.includes(progress.turn)) return;

  if (
    progress.turn !== null &&
    progress.displaced === null &&
    contestantExists(state, progress.turn)
  ) {
    progress.displaced = progress.turn;
  }
  if (present.length === 0) {
    progress.turn = null;
    return;
  }
  const anchor = progress.turn ?? progress.displaced;
  progress.turn =
    progress.roundAnswered === 0 || anchor === null
      ? (randomItem(state, present) ?? null)
      : pickAfter(state, anchor);
}

/** Turn after a finished question. */
export function advanceTurn(
  state: GameState,
  quiz: QuizDoc,
  correctContestant: string | null,
): void {
  const progress = state.progress;
  if (quiz.settings.turnRule === 'correctPicks') {
    const keeper = correctContestant ?? progress.turn;
    progress.turn =
      keeper !== null && isContestantPresent(state, keeper) ? keeper : pickAfter(state, keeper);
  } else {
    progress.turn = pickAfter(state, progress.turn);
  }
}
