import type { QuizDoc } from '@quizzer/shared';
import { reduce } from './reduce';
import { nextDeadline, normalizeQuestionTimers } from './timers';
import { reconcile } from './turns';
import type {
  Actor,
  EngineInput,
  EngineResult,
  GameState,
  MediaInfo,
  Progress,
  UndoLabel,
} from './types';

export const UNDO_LIMIT = 30;

export interface UndoEntry {
  progress: Progress;
  label: UndoLabel;
}

/**
 * Restores an earlier game progress. Presence and roster stay as they are now; timers are
 * normalized (answer timer gone, fresh buzzer window, clips paused) and the turn reconciled.
 */
export function applyUndo(
  state: GameState,
  snapshot: Progress,
  quiz: QuizDoc,
  now: number,
): EngineResult {
  if (state.status !== 'running') return { ok: false, code: 'INVALID_PHASE' };
  const draft = structuredClone(state);
  draft.progress = structuredClone(snapshot);
  normalizeQuestionTimers(draft, quiz, now);
  reconcile(draft);
  return { ok: true, state: draft, changed: true, fx: [], undo: null };
}

export interface GameSessionOptions {
  state: GameState;
  quiz: QuizDoc;
  media?: MediaInfo;
  undoLimit?: number;
}

/**
 * Game state plus undo stack, without any I/O. The server's game room wraps one of these with
 * sockets, timers and persistence; the tests drive it directly. The undo stack lives only in
 * memory, so it is gone after a restart.
 */
export class GameSession {
  state: GameState;
  quiz: QuizDoc;
  media: MediaInfo;
  private readonly undoLimit: number;
  private readonly undoStack: UndoEntry[] = [];

  constructor(options: GameSessionOptions) {
    this.state = options.state;
    this.quiz = options.quiz;
    this.media = options.media ?? {};
    this.undoLimit = options.undoLimit ?? UNDO_LIMIT;
  }

  dispatch(input: EngineInput, actor: Actor, now: number): EngineResult {
    const result = reduce(this.state, input, { now, actor, quiz: this.quiz, media: this.media });
    if (!result.ok || !result.changed) return result;
    if (result.undo) {
      this.undoStack.push({ progress: this.state.progress, label: result.undo });
      if (this.undoStack.length > this.undoLimit) this.undoStack.shift();
    }
    this.state = result.state;
    if (this.state.status !== 'running') this.undoStack.length = 0;
    return result;
  }

  undo(now: number): EngineResult {
    const entry = this.undoStack.at(-1);
    if (!entry) return { ok: false, code: 'INVALID_PHASE' };
    const result = applyUndo(this.state, entry.progress, this.quiz, now);
    if (result.ok) {
      this.undoStack.pop();
      this.state = result.state;
    }
    return result;
  }

  /** What the next undo would take back, shown to the hosts. */
  get undoLabel(): UndoLabel | null {
    return this.undoStack.at(-1)?.label ?? null;
  }

  get undoDepth(): number {
    return this.undoStack.length;
  }

  nextDeadline(): number | null {
    return nextDeadline(this.state);
  }
}
