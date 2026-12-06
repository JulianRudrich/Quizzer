import {
  MAX_TEAMS,
  MIN_TEAMS,
  PLAYER_COLORS,
  TEAM_NAME_MAX,
  TEAM_PRESETS,
  type HostCommand,
} from '@quizzer/shared';
import { activePlayers, membersOf } from './contestants';
import { NOOP, type Handler } from './handler';
import { shuffled } from './rng';
import type { GameState, Player, Team } from './types';

type Command<T extends HostCommand['type']> = Extract<HostCommand, { type: T }>;

export function nextPlayerColor(state: GameState): string {
  const taken = new Set(activePlayers(state).map((p) => p.color));
  return PLAYER_COLORS.find((color) => !taken.has(color)) ?? PLAYER_COLORS[0];
}

function newTeam(state: GameState, existing: readonly Team[], name?: string): Team {
  const takenColors = new Set(existing.map((t) => t.color));
  const preset = TEAM_PRESETS.find((p) => !takenColors.has(p.color)) ?? TEAM_PRESETS[0];
  const id = `team-${state.nextTeamNo}`;
  state.nextTeamNo += 1;
  return { id, name: name ?? preset.name, color: preset.color };
}

/** Team with the fewest active members; the first one on a tie. */
export function smallestTeam(state: GameState): Team | undefined {
  let best: Team | undefined;
  let bestSize = Infinity;
  for (const team of state.teams) {
    const size = membersOf(state, team.id).length;
    if (size < bestSize) {
      best = team;
      bestSize = size;
    }
  }
  return best;
}

function hasValidTeam(state: GameState, player: Player): boolean {
  return player.teamId !== null && state.teams.some((t) => t.id === player.teamId);
}

/** At least two teams, and every active player in one of them. */
function ensureTeams(state: GameState): void {
  while (state.teams.length < MIN_TEAMS) state.teams.push(newTeam(state, state.teams));
  for (const player of activePlayers(state)) {
    if (!hasValidTeam(state, player)) player.teamId = smallestTeam(state)?.id ?? null;
  }
}

function cleanTeamName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= TEAM_NAME_MAX ? trimmed : null;
}

export const setMode: Handler<Command<'setMode'>> = (state, input) => {
  if (state.status !== 'lobby') return 'INVALID_PHASE';
  if (state.mode === input.mode) return NOOP;
  state.mode = input.mode;
  if (state.mode === 'teams') ensureTeams(state);
  return undefined;
};

export const setTeams: Handler<Command<'setTeams'>> = (state, input) => {
  if (state.status !== 'lobby' || state.mode !== 'teams') return 'INVALID_PHASE';
  if (input.teams.length < MIN_TEAMS || input.teams.length > MAX_TEAMS) return 'INVALID_PAYLOAD';

  const active = new Set(activePlayers(state).map((p) => p.id));
  const seenTeams = new Set<string>();
  const seenMembers = new Set<string>();
  for (const team of input.teams) {
    if (team.id !== null) {
      if (seenTeams.has(team.id) || !state.teams.some((t) => t.id === team.id))
        return 'INVALID_PAYLOAD';
      seenTeams.add(team.id);
    }
    if (cleanTeamName(team.name) === null) return 'INVALID_PAYLOAD';
    for (const memberId of team.memberIds) {
      if (seenMembers.has(memberId) || !active.has(memberId)) return 'INVALID_PAYLOAD';
      seenMembers.add(memberId);
    }
  }
  if (seenMembers.size !== active.size) return 'INVALID_PAYLOAD';

  const teams: Team[] = [];
  for (const spec of input.teams) {
    const name = cleanTeamName(spec.name) ?? '';
    const existing = spec.id === null ? undefined : state.teams.find((t) => t.id === spec.id);
    const team = existing
      ? { ...existing, name }
      : newTeam(state, [...teams, ...state.teams], name);
    teams.push(team);
    for (const memberId of spec.memberIds) {
      const player = state.players[memberId];
      if (player) player.teamId = team.id;
    }
  }
  state.teams = teams;
  return undefined;
};

export const shuffleTeams: Handler<Command<'shuffleTeams'>> = (state) => {
  if (state.status !== 'lobby' || state.mode !== 'teams') return 'INVALID_PHASE';
  const order = shuffled(
    state,
    activePlayers(state).map((p) => p.id),
  );
  order.forEach((playerId, index) => {
    const player = state.players[playerId];
    const team = state.teams[index % state.teams.length];
    if (player && team) player.teamId = team.id;
  });
  return undefined;
};

export const setTeamPick: Handler<Command<'setTeamPick'>> = (state, input) => {
  if (state.status !== 'lobby') return 'INVALID_PHASE';
  if (state.teamPickOpen === input.open) return NOOP;
  state.teamPickOpen = input.open;
  return undefined;
};

export const reorderSeats: Handler<Command<'reorderSeats'>> = (state, input) => {
  if (state.status !== 'lobby') return 'INVALID_PHASE';
  const current = new Set(state.seatOrder);
  const proposed = new Set(input.playerIds);
  if (proposed.size !== input.playerIds.length || proposed.size !== current.size)
    return 'INVALID_PAYLOAD';
  for (const id of proposed) if (!current.has(id)) return 'INVALID_PAYLOAD';
  if (input.playerIds.every((id, index) => state.seatOrder[index] === id)) return NOOP;
  state.seatOrder = [...input.playerIds];
  return undefined;
};

export const renameTeam: Handler<Command<'renameTeam'>> = (state, input) => {
  if (state.status !== 'lobby' && state.status !== 'running') return 'INVALID_PHASE';
  const team = state.teams.find((t) => t.id === input.teamId);
  if (!team) return 'NOT_FOUND';
  const name = cleanTeamName(input.name);
  if (name === null) return 'INVALID_PAYLOAD';
  if (team.name === name) return NOOP;
  team.name = name;
  return undefined;
};

export const assignTeam: Handler<Command<'assignTeam'>> = (state, input) => {
  if (state.status !== 'lobby' && state.status !== 'running') return 'INVALID_PHASE';
  if (state.mode !== 'teams') return 'INVALID_PHASE';
  const player = state.players[input.playerId];
  if (!player || player.kicked) return 'NOT_FOUND';
  if (!state.teams.some((t) => t.id === input.teamId)) return 'NOT_FOUND';
  if (player.teamId === input.teamId) return NOOP;
  player.teamId = input.teamId;
  return undefined;
};

/** Player picks their own team while the host allows it (lobby only). */
export const pickTeam: Handler<{ type: 'pickTeam'; teamId: string }> = (state, input, ctx) => {
  if (state.status !== 'lobby' || state.mode !== 'teams' || !state.teamPickOpen)
    return 'INVALID_PHASE';
  const player = ctx.actor.userId === null ? undefined : state.players[ctx.actor.userId];
  if (!player || player.kicked) return 'FORBIDDEN';
  if (!state.teams.some((t) => t.id === input.teamId)) return 'NOT_FOUND';
  if (player.teamId === input.teamId) return NOOP;
  player.teamId = input.teamId;
  return undefined;
};

/** Removes empty teams when the game starts; false if fewer than two teams are left. */
export function finalizeTeams(state: GameState): boolean {
  state.teams = state.teams.filter((team) => membersOf(state, team.id).length > 0);
  return state.teams.length >= MIN_TEAMS;
}
