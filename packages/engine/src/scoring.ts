import {
  activePlayers,
  contestantColor,
  contestantIds,
  contestantName,
  contestantOfPlayer,
  membersOf,
  presentContestants,
} from './contestants';
import type { GameState } from './types';

/** points × factor, rounded half away from zero (after removing float noise like 74.99999999). */
export function roundPoints(value: number): number {
  const cleaned = Number(value.toFixed(6));
  const rounded = Math.sign(cleaned) * Math.round(Math.abs(cleaned));
  return rounded === 0 ? 0 : rounded;
}

/** Score per contestant ID: sum of all attempt deltas and adjustments. */
export function computeScores(state: GameState): Map<string, number> {
  const scores = new Map<string, number>();
  for (const id of contestantIds(state)) scores.set(id, 0);
  const add = (id: string, delta: number) => scores.set(id, (scores.get(id) ?? 0) + delta);
  for (const attempt of state.progress.attempts) add(attempt.contestantId, attempt.delta);
  for (const adjustment of state.progress.adjustments)
    add(adjustment.contestantId, adjustment.delta);
  return scores;
}

export function hasParticipated(state: GameState, contestantId: string): boolean {
  const participants = new Set(state.progress.participants);
  return membersOf(state, contestantId).some((p) => participants.has(p.id));
}

export interface Standing {
  contestantId: string;
  name: string;
  color: string;
  score: number;
  /** Competition ranking: 1, 1, 3, … */
  rank: number;
  winner: boolean;
}

/**
 * Ranking for the finale and the result: everyone who took part (or, before the first finished
 * question, everyone present). Winners are all with the best score, but only with at least two
 * contestants and a best score above 0, as in the original.
 */
export function computeStandings(state: GameState): Standing[] {
  const scores = computeScores(state);
  const participated = contestantIds(state).filter((id) => hasParticipated(state, id));
  const ranked = participated.length > 0 ? participated : presentContestants(state);
  const rows = ranked
    .map((id, order) => ({ id, order, score: scores.get(id) ?? 0 }))
    .sort((a, b) => b.score - a.score || a.order - b.order);
  const best = rows[0]?.score ?? 0;
  const withWinners = rows.length >= 2 && best > 0;
  return rows.map((row) => ({
    contestantId: row.id,
    name: contestantName(state, row.id),
    color: contestantColor(state, row.id),
    score: row.score,
    rank: rows.findIndex((other) => other.score === row.score) + 1,
    winner: withWinners && row.score === best,
  }));
}

export interface PlayerResult {
  playerId: string;
  name: string;
  color: string;
  contestantId: string | null;
  teamName: string | null;
  /** Score of the player's contestant (the team score in team mode). */
  score: number;
  rank: number | null;
  winner: boolean;
  participated: boolean;
}

/** One row per active player for `game_players`. */
export function computePlayerResults(state: GameState): PlayerResult[] {
  const scores = computeScores(state);
  const standings = new Map(computeStandings(state).map((s) => [s.contestantId, s]));
  const participants = new Set(state.progress.participants);
  return activePlayers(state).map((player) => {
    const contestantId = contestantOfPlayer(state, player.id);
    const standing = contestantId === null ? undefined : standings.get(contestantId);
    return {
      playerId: player.id,
      name: player.name,
      color: player.color,
      contestantId,
      teamName:
        state.mode === 'teams' && contestantId !== null
          ? contestantName(state, contestantId)
          : null,
      score: contestantId === null ? 0 : (scores.get(contestantId) ?? 0),
      rank: standing?.rank ?? null,
      winner: standing?.winner ?? false,
      participated: participants.has(player.id),
    };
  });
}
