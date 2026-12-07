import type { GameView, ViewPlayer, ViewTeam } from '@quizzer/engine';
import { type HostCommand, MAX_TEAMS, MIN_TEAMS, TEAM_PRESETS } from '@quizzer/shared';

/**
 * Team helpers for the lobby and the stage. Adding and removing teams goes through `setTeams`,
 * which takes the complete line-up: every active player in exactly one team.
 */

type TeamsView = Pick<GameView, 'players' | 'teams'>;
type SetTeams = Extract<HostCommand, { type: 'setTeams' }>;
type TeamSpec = SetTeams['teams'][number];

/** A team's players, in the order of `view.players`. */
export function teamMembers(view: Pick<GameView, 'players'>, teamId: string): ViewPlayer[] {
  return view.players.filter((player) => player.teamId === teamId);
}

/** Names of the players behind a contestant in team mode; none for solo contestants. */
export function memberNames(
  view: Pick<GameView, 'mode' | 'players'>,
  contestantId: string,
): string[] {
  if (view.mode !== 'teams') return [];
  return view.players
    .filter((player) => player.contestantId === contestantId)
    .map((player) => player.name);
}

/** Teams that have at least one player; the game needs two of them. */
export function filledTeams(view: TeamsView): number {
  return view.teams.filter((team) => view.players.some((player) => player.teamId === team.id))
    .length;
}

/** Whether the host may start: someone to play, and in team mode two teams with players. */
export function canStart(view: Pick<GameView, 'mode' | 'players' | 'teams'>): boolean {
  return view.mode === 'teams' ? filledTeams(view) >= MIN_TEAMS : view.players.length > 0;
}

export function canAddTeam(view: Pick<GameView, 'teams'>): boolean {
  return view.teams.length < MAX_TEAMS;
}

export function canRemoveTeam(view: Pick<GameView, 'teams'>): boolean {
  return view.teams.length > MIN_TEAMS;
}

/** Name for a new team: the preset the engine will colour it with (first colour not taken). */
export function nextTeamName(teams: readonly ViewTeam[]): string {
  const taken = new Set(teams.map((team) => team.color));
  return (TEAM_PRESETS.find((preset) => !taken.has(preset.color)) ?? TEAM_PRESETS[0]).name;
}

function smallest(plan: readonly TeamSpec[]): TeamSpec | undefined {
  let best: TeamSpec | undefined;
  for (const team of plan) {
    if (!best || team.memberIds.length < best.memberIds.length) best = team;
  }
  return best;
}

/** The current line-up; a player without a (known) team joins the smallest one. */
function currentPlan(view: TeamsView): TeamSpec[] {
  const plan: TeamSpec[] = view.teams.map((team) => ({
    id: team.id,
    name: team.name,
    memberIds: [],
  }));
  for (const player of view.players) {
    const team = plan.find((spec) => spec.id === player.teamId) ?? smallest(plan);
    team?.memberIds.push(player.id);
  }
  return plan;
}

/** Adds an empty team, or null when there are already as many teams as allowed. */
export function addTeamCommand(view: TeamsView): SetTeams | null {
  if (!canAddTeam(view)) return null;
  return {
    type: 'setTeams',
    teams: [...currentPlan(view), { id: null, name: nextTeamName(view.teams), memberIds: [] }],
  };
}

/** Removes a team; its players move one by one to the smallest of the other teams. */
export function removeTeamCommand(view: TeamsView, teamId: string): SetTeams | null {
  if (!canRemoveTeam(view)) return null;
  const plan = currentPlan(view);
  const removed = plan.find((team) => team.id === teamId);
  if (!removed) return null;
  const rest = plan.filter((team) => team !== removed);
  for (const memberId of removed.memberIds) smallest(rest)?.memberIds.push(memberId);
  return { type: 'setTeams', teams: rest };
}
