import type { Ack } from '@quizzer/shared';

/** The acknowledgement callback of a Socket.IO event; clients may leave it out. */
export type Reply<T> = ((result: Ack<T>) => void) | undefined;

export function answer<T>(reply: Reply<T>, result: Ack<T>): void {
  if (typeof reply === 'function') reply(result);
}
