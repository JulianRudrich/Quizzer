import type { GameState, Progress } from './types';

export function initialProgress(): Progress {
  return {
    roundIndex: 0,
    roundAnswered: 0,
    turn: null,
    displaced: null,
    participants: [],
    tiles: {},
    attempts: [],
    adjustments: [],
    question: null,
    finale: null,
  };
}

export interface CreateGameOptions {
  /** Seed for the game's random numbers (start player, team shuffle); any 32-bit integer. */
  seed: number;
  now: number;
}

/** A new game in the lobby, solo mode, without players. */
export function createGame({ seed, now }: CreateGameOptions): GameState {
  return {
    v: 1,
    status: 'lobby',
    mode: 'solo',
    rng: seed >>> 0,
    seq: 0,
    createdAt: now,
    startedAt: null,
    endedAt: null,
    recorded: false,
    players: {},
    seatOrder: [],
    teams: [],
    teamPickOpen: false,
    nextTeamNo: 1,
    progress: initialProgress(),
  };
}
