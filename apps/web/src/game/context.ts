import type { GameView } from '@quizzer/engine';
import type { UserDto } from '@quizzer/shared';
import { createContext, useContext, useEffect, useState } from 'react';
import { useStore } from 'zustand';
import type { MediaPool } from '../media/pool';
import type { GameSession, GameState } from './session';

export interface GameContextValue {
  session: GameSession;
  user: UserDto;
  /** The page's clip players and sound effects. */
  pool: MediaPool;
  /** The presentation: the game as a big screen for a stream, without controls. */
  presenting: boolean;
}

export const GameContext = createContext<GameContextValue | null>(null);

export function useGame(): GameContextValue {
  const value = useContext(GameContext);
  if (!value) throw new Error('useGame must be used inside the game page');
  return value;
}

/** A slice of the session's state; select fields, not new objects (they would re-render). */
export function useGameState<T>(selector: (state: GameState) => T): T {
  return useStore(useGame().session.store, selector);
}

/** Commands are on their way, or the connection is gone: buttons wait. */
export function useBusy(): boolean {
  return useGameState((state) => state.pending > 0 || !state.connected);
}

/** The newest view; only for components shown once the game is joined. */
export function useView(): GameView {
  const view = useGameState((state) => state.view);
  if (!view) throw new Error('no game view yet');
  return view;
}

/** The server's time, updated every `intervalMs` while `active` (for countdowns). */
export function useServerNow(active: boolean, intervalMs = 200): number {
  const { session } = useGame();
  const [now, setNow] = useState(() => session.clock.serverNow());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(session.clock.serverNow());
    // Right away too: `now` may be from long ago when the countdown starts.
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, intervalMs);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [active, intervalMs, session]);
  return now;
}
