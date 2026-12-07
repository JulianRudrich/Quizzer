/**
 * Time for game rooms: the current time for the engine and timers for deadlines and throttled
 * saves. Tests replace it with a clock they move forward by hand.
 */
export interface GameClock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Calls `callback` after `delayMs`; returns a function that cancels the timer. */
  setTimer(callback: () => void, delayMs: number): () => void;
}

export function systemClock(now: () => Date = () => new Date()): GameClock {
  return {
    now: () => now().getTime(),
    setTimer(callback, delayMs) {
      const timer = setTimeout(callback, delayMs);
      // Pending game timers alone must not keep the process alive.
      timer.unref();
      return () => clearTimeout(timer);
    },
  };
}
