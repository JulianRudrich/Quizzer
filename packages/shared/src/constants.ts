/** Default display name of the app; overridable via APP_NAME on the server. */
export const DEFAULT_APP_NAME = 'Dinopardy!';

/** Upper bound for players in a single game (host and spectators excluded). */
export const MAX_PLAYERS_LIMIT = 10;

/**
 * Player colors in join order. The first six are the colors of the original Dinopardy;
 * a player gets the first color no other active player has.
 */
export const PLAYER_COLORS = [
  '#ff6b6b',
  '#4fd1c5',
  '#f6ad55',
  '#b794f4',
  '#68d391',
  '#63b3ed',
  '#f687b3',
  '#f6e05e',
  '#a3e635',
  '#c4a484',
] as const;

/** Teams in team mode: name and color of each new team, in creation order. */
export const TEAM_PRESETS = [
  { name: 'Team Rot', color: '#ff6b6b' },
  { name: 'Team Blau', color: '#63b3ed' },
  { name: 'Team Grün', color: '#68d391' },
  { name: 'Team Gelb', color: '#f6e05e' },
  { name: 'Team Lila', color: '#b794f4' },
] as const;

export const MIN_TEAMS = 2;
export const MAX_TEAMS = TEAM_PRESETS.length;
export const TEAM_NAME_MAX = 24;
