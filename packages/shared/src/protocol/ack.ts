import { z } from 'zod';

/** Error codes of acknowledgements (Socket.IO requests). */
export const AckErrorCode = z.enum([
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'INVALID_PAYLOAD',
  'RATE_LIMITED',
  'INTERNAL',
  // Games
  /** The command does not fit the current phase of the game. */
  'INVALID_PHASE',
  /** A host command was sent for an older state than the current one. */
  'STALE_REV',
  /** A buzz for a buzzer window that is already over. */
  'STALE',
  'GAME_FULL',
  'NOT_ENOUGH_PLAYERS',
  /** The quiz no longer passes the play check. */
  'NOT_PLAYABLE',
]);
export type AckErrorCode = z.infer<typeof AckErrorCode>;

/** Answer to every client request that takes an acknowledgement callback. */
export type Ack<T> = { ok: true; data: T } | { ok: false; code: AckErrorCode; message?: string };
