import type { GameState, Player } from './types';

/**
 * Every rule works on contestants: in solo mode each player is one, in team mode each team.
 * A buzz counts for the player's contestant; a team is present as soon as one member is.
 */

export function isPlayerPresent(player: Player): boolean {
  return !player.kicked && player.presence !== 'away';
}

/** Players who are part of the game (not kicked), in seat order. */
export function activePlayers(state: GameState): Player[] {
  const players: Player[] = [];
  for (const id of state.seatOrder) {
    const player = state.players[id];
    if (player && !player.kicked) players.push(player);
  }
  return players;
}

/** All contestants in turn order, present or not. */
export function contestantIds(state: GameState): string[] {
  return state.mode === 'solo'
    ? activePlayers(state).map((p) => p.id)
    : state.teams.map((t) => t.id);
}

export function contestantExists(state: GameState, contestantId: string): boolean {
  return contestantIds(state).includes(contestantId);
}

export function contestantOfPlayer(state: GameState, playerId: string): string | null {
  const player = state.players[playerId];
  if (!player || player.kicked) return null;
  if (state.mode === 'solo') return player.id;
  return player.teamId !== null && state.teams.some((t) => t.id === player.teamId)
    ? player.teamId
    : null;
}

export function membersOf(state: GameState, contestantId: string): Player[] {
  if (state.mode === 'solo') {
    const player = state.players[contestantId];
    return player && !player.kicked ? [player] : [];
  }
  return activePlayers(state).filter((p) => p.teamId === contestantId);
}

export function isContestantPresent(state: GameState, contestantId: string): boolean {
  return membersOf(state, contestantId).some(isPlayerPresent);
}

export function presentContestants(state: GameState): string[] {
  return contestantIds(state).filter((id) => isContestantPresent(state, id));
}

export function contestantName(state: GameState, contestantId: string): string {
  if (state.mode === 'solo') return state.players[contestantId]?.name ?? '';
  return state.teams.find((t) => t.id === contestantId)?.name ?? '';
}

export function contestantColor(state: GameState, contestantId: string): string {
  if (state.mode === 'solo') return state.players[contestantId]?.color ?? '';
  return state.teams.find((t) => t.id === contestantId)?.color ?? '';
}
