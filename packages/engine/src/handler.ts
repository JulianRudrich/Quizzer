import type { EngineContext, EngineErrorCode, Effect, GameState, UndoLabel } from './types';

/** Returned by a handler that left the state untouched. */
export const NOOP = 'NOOP';

/** Nothing (state changed), NOOP, or an error code (the draft is thrown away). */
export type HandlerResult = EngineErrorCode | typeof NOOP | undefined;

export interface HandlerOutput {
  fx: Effect[];
  undo: UndoLabel | null;
}

/** Handlers mutate a draft copy of the state. */
export type Handler<I> = (
  state: GameState,
  input: I,
  ctx: EngineContext,
  out: HandlerOutput,
) => HandlerResult;
