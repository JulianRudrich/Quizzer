import { z } from 'zod';
import { HostCommand, PlayerCommand } from './commands';
import { UserRef } from './quiz';

/**
 * Join codes leave out 0/O and 1/I, so they can be read out in a voice chat. 32 symbols and
 * 6 characters give about a billion codes; only open games hold one.
 */
export const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const JOIN_CODE_LENGTH = 6;

/** Accepts what people type ("ab3-k7q", spaces) and normalizes it to "AB3K7Q". */
export const JoinCode = z
  .string()
  .max(32)
  .transform((code) => code.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[A-HJ-NP-Z2-9]{6}$/, 'invalid join code'));
export type JoinCode = z.infer<typeof JoinCode>;

export const GameStatus = z.enum(['lobby', 'running', 'finished', 'aborted']);
export type GameStatus = z.infer<typeof GameStatus>;

/** Hosts are the quiz's authors; everyone else plays or watches. */
export const GameRole = z.enum(['host', 'player', 'spectator']);
export type GameRole = z.infer<typeof GameRole>;

/** What every member sees of an open game, e.g. on the dashboard. */
export const GameSummary = z.object({
  id: z.string(),
  code: z.string(),
  quizTitle: z.string(),
  status: GameStatus,
  host: UserRef,
  /** Players who have joined (kicked ones not counted). */
  players: z.int().min(0),
  createdAt: z.string(),
});
export type GameSummary = z.infer<typeof GameSummary>;

/** POST /api/games: opens a lobby for a quiz the caller is an author of. */
export const CreateGameBody = z.object({ quizId: z.uuid() });
export type CreateGameBody = z.infer<typeof CreateGameBody>;

export const CreateGameResponse = z.object({ game: GameSummary });
export type CreateGameResponse = z.infer<typeof CreateGameResponse>;

/** GET /api/games: the open games (lobby or running), newest first. */
export const GameListResponse = z.object({ games: z.array(GameSummary) });
export type GameListResponse = z.infer<typeof GameListResponse>;

// Realtime (Socket.IO) -------------------------------------------------------------------------

const GameRef = z.uuid();

/**
 * game:join → Ack<GameJoinResult>. Authors of the quiz join as hosts; everyone else as
 * player, or as spectator when asked (or when the game is full).
 */
export const GameJoinPayload = z.object({
  code: JoinCode,
  as: z.enum(['player', 'spectator']).optional(),
});
export type GameJoinPayload = z.input<typeof GameJoinPayload>;

/**
 * The view's shape comes from the engine's projections (`GameView`); the shared package
 * cannot depend on the engine, so it is a type parameter here.
 */
export interface GameJoinResult<View = unknown> {
  gameId: string;
  code: string;
  quizTitle: string;
  role: GameRole;
  rev: number;
  view: View;
}

/**
 * game:cmd → Ack<GameCmdResult>. The server checks the command against the sender's role;
 * the result arrives as a `game:state` event for everyone.
 */
export const GameCmdPayload = z.object({
  gameId: GameRef,
  /** The state revision the host acted on; host commands for an older one fail (STALE_REV). */
  rev: z.int().min(0).optional(),
  cmd: z.union([HostCommand, PlayerCommand]),
});
export type GameCmdPayload = z.infer<typeof GameCmdPayload>;

export interface GameCmdResult {
  rev: number;
}

/** game:undo → Ack<GameCmdResult>: takes back the last game action (hosts only). */
export const GameUndoPayload = z.object({ gameId: GameRef, rev: z.int().min(0) });
export type GameUndoPayload = z.infer<typeof GameUndoPayload>;

/** game:leave (no acknowledgement) */
export const GameLeavePayload = z.object({ gameId: GameRef });
export type GameLeavePayload = z.infer<typeof GameLeavePayload>;

/** clock:ping → ClockPong: the client estimates the offset of its clock to the server's. */
export const ClockPingPayload = z.object({ t0: z.number() });
export type ClockPingPayload = z.infer<typeof ClockPingPayload>;

export interface ClockPong {
  /** The client's time when it sent the ping. */
  t0: number;
  /** The server's time when it answered. */
  ts: number;
}

/** The complete view for the receiver's role after every change (no patches). */
export interface GameStateEvent<View = unknown> {
  gameId: string;
  rev: number;
  view: View;
}

/** One-off effects for sounds and animations (the engine's `Effect`s). */
export interface GameFxEvent<Fx = unknown> {
  gameId: string;
  fx: Fx[];
}

/** A host removed the receiver from the game. */
export interface GameKickedEvent {
  gameId: string;
}
