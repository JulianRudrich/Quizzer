import { z } from 'zod';
import { MAX_TEAMS, MIN_TEAMS, TEAM_NAME_MAX } from '../constants';

/**
 * Commands clients send to a running game (`game:cmd`). The server validates every payload
 * against these schemas before the engine sees it; the engine then checks role and phase.
 */

const EntityId = z.string().min(1).max(64);

const TeamName = z.string().trim().min(1).max(TEAM_NAME_MAX);

export const GameMode = z.enum(['solo', 'teams']);
export type GameMode = z.infer<typeof GameMode>;

export const MediaSlot = z.enum(['prompt', 'answer']);
export type MediaSlot = z.infer<typeof MediaSlot>;

export const MediaAction = z.enum(['play', 'pause', 'restart', 'seek']);
export type MediaAction = z.infer<typeof MediaAction>;

export const HostCommand = z.discriminatedUnion('type', [
  // Lobby
  z.object({ type: z.literal('setMode'), mode: GameMode }),
  z.object({
    type: z.literal('setTeams'),
    teams: z
      .array(
        z.object({
          /** Existing team, or null for a new one. */
          id: EntityId.nullable(),
          name: TeamName,
          memberIds: z.array(EntityId).max(64),
        }),
      )
      .min(MIN_TEAMS)
      .max(MAX_TEAMS),
  }),
  z.object({ type: z.literal('shuffleTeams') }),
  z.object({ type: z.literal('setTeamPick'), open: z.boolean() }),
  z.object({ type: z.literal('reorderSeats'), playerIds: z.array(EntityId).max(64) }),
  z.object({ type: z.literal('startGame') }),
  // Lobby and game
  z.object({ type: z.literal('renameTeam'), teamId: EntityId, name: TeamName }),
  z.object({ type: z.literal('assignTeam'), playerId: EntityId, teamId: EntityId }),
  z.object({ type: z.literal('kick'), playerId: EntityId }),
  z.object({ type: z.literal('endGame'), record: z.boolean() }),
  // Board
  z.object({ type: z.literal('openTile'), questionId: EntityId }),
  z.object({ type: z.literal('switchRound'), roundIndex: z.int().min(0).max(31) }),
  z.object({ type: z.literal('setTurn'), contestantId: EntityId }),
  z.object({
    type: z.literal('adjustScore'),
    contestantId: EntityId,
    delta: z
      .int()
      .min(-1_000_000)
      .max(1_000_000)
      .refine((delta) => delta !== 0, 'delta must not be 0'),
  }),
  z.object({ type: z.literal('showFinale') }),
  z.object({ type: z.literal('hideFinale') }),
  // Open question
  z.object({ type: z.literal('startAnswerTimer') }),
  z.object({ type: z.literal('judge'), correct: z.boolean() }),
  z.object({ type: z.literal('skipBuzzer') }),
  z.object({ type: z.literal('reveal') }),
  z.object({ type: z.literal('setImageStep'), step: z.int().min(0).max(16) }),
  z.object({ type: z.literal('closeQuestion') }),
  z.object({
    type: z.literal('media'),
    slot: MediaSlot,
    action: MediaAction,
    /** Target position for `seek`, in ms from the start of the file. */
    posMs: z
      .int()
      .min(0)
      .max(24 * 60 * 60 * 1000)
      .optional(),
  }),
]);
export type HostCommand = z.infer<typeof HostCommand>;

export const PlayerCommand = z.discriminatedUnion('type', [
  /** `windowId` names the buzzer window, so a late buzz cannot land in the next one. */
  z.object({ type: z.literal('buzz'), windowId: z.int().min(0) }),
  z.object({ type: z.literal('pickTeam'), teamId: EntityId }),
  z.object({ type: z.literal('setCam'), on: z.boolean() }),
  /**
   * The player's browser has loaded (or lost) the clip of a slot. `openedAt` names the opening
   * of the question, so a late report cannot count for the next one.
   */
  z.object({
    type: z.literal('mediaReady'),
    openedAt: z.number().int().min(0),
    slot: MediaSlot,
    ready: z.boolean(),
  }),
]);
export type PlayerCommand = z.infer<typeof PlayerCommand>;
