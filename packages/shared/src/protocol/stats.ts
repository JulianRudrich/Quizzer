import { z } from 'zod';
import { GameMode } from './commands';
import { UserRef } from './quiz';

/*
 * Leaderboard and history. Both count finished games the host recorded ("werten"); test games
 * and aborted games appear in neither.
 */

/** `year`: since 1 January (German time); `90d`: the last 90 days. */
export const StatsPeriod = z.enum(['all', 'year', '90d']);
export type StatsPeriod = z.infer<typeof StatsPeriod>;

export const StatsMode = z.enum(['all', 'solo', 'teams']);
export type StatsMode = z.infer<typeof StatsMode>;

/** GET /api/leaderboard */
export const LeaderboardQuery = z.object({
  period: StatsPeriod.default('all'),
  mode: StatsMode.default('all'),
});
export type LeaderboardQuery = z.infer<typeof LeaderboardQuery>;

/**
 * One member over all games they took part in. Team games count for every member, with the
 * team's score.
 */
export const LeaderboardEntry = z.object({
  /** By wins, then games (as in the original); equal ones share a rank. */
  rank: z.int().min(1),
  user: UserRef,
  games: z.int().min(1),
  wins: z.int().min(0),
  points: z.int(),
  best: z.int(),
});
export type LeaderboardEntry = z.infer<typeof LeaderboardEntry>;

export const QuizmasterEntry = z.object({
  rank: z.int().min(1),
  user: UserRef,
  /** Recorded games this member opened as host. */
  hosted: z.int().min(1),
});
export type QuizmasterEntry = z.infer<typeof QuizmasterEntry>;

export const LeaderboardResponse = z.object({
  players: z.array(LeaderboardEntry),
  quizmasters: z.array(QuizmasterEntry),
});
export type LeaderboardResponse = z.infer<typeof LeaderboardResponse>;

export const HISTORY_PAGE_SIZE = 20;

/** GET /api/history: newest first; `before` is the `next` of the previous page. */
export const HistoryListQuery = z.object({
  before: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(HISTORY_PAGE_SIZE),
});
export type HistoryListQuery = z.infer<typeof HistoryListQuery>;

/** One evening in the list. */
export const HistoryEntry = z.object({
  id: z.string(),
  quizTitle: z.string(),
  host: UserRef,
  mode: GameMode,
  startedAt: z.string().nullable(),
  endedAt: z.string(),
  /** Players who took part. */
  players: z.int().min(0),
  /** Names of the winners: players, or teams in team mode. Empty without a winner. */
  winners: z.array(z.string()),
});
export type HistoryEntry = z.infer<typeof HistoryEntry>;

export const HistoryListResponse = z.object({
  games: z.array(HistoryEntry),
  /** Cursor for the next page, null on the last one. */
  next: z.string().nullable(),
});
export type HistoryListResponse = z.infer<typeof HistoryListResponse>;

export const HistoryImage = z.object({ url: z.string(), thumbUrl: z.string() });
export type HistoryImage = z.infer<typeof HistoryImage>;

const Bounds = { startMs: z.int().min(0), endMs: z.int().min(0).nullable() };

export const HistoryClip = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('audio'), url: z.string(), ...Bounds }),
  z.object({
    kind: z.literal('video'),
    url: z.string(),
    posterUrl: z.string().nullable(),
    hideVideo: z.boolean(),
    ...Bounds,
  }),
  z.object({ kind: z.literal('youtube'), videoId: z.string(), hideVideo: z.boolean(), ...Bounds }),
]);
export type HistoryClip = z.infer<typeof HistoryClip>;

/** A side of a played question; files that are gone are left out. */
export const HistorySide = z.object({
  text: z.string(),
  image: HistoryImage.nullable(),
  clip: HistoryClip.nullable(),
});
export type HistorySide = z.infer<typeof HistorySide>;

/** A judged answer, in the order they were given. */
export const HistoryAttempt = z.object({
  /** The player, or in team mode the team. */
  contestant: z.string(),
  /** In team mode: who buzzed for the team; null when the team answered on its turn. */
  player: z.string().nullable(),
  color: z.string(),
  kind: z.enum(['turn', 'buzz']),
  correct: z.boolean(),
  delta: z.int(),
});
export type HistoryAttempt = z.infer<typeof HistoryAttempt>;

/**
 * A field of the board. Only played questions carry their content: an author may still use the
 * others in another game.
 */
export const HistoryQuestion = z.object({
  points: z.int(),
  played: z.boolean(),
  prompt: HistorySide.nullable(),
  answer: HistorySide.nullable(),
  attempts: z.array(HistoryAttempt),
});
export type HistoryQuestion = z.infer<typeof HistoryQuestion>;

export const HistoryCategory = z.object({
  name: z.string(),
  questions: z.array(HistoryQuestion),
});
export type HistoryCategory = z.infer<typeof HistoryCategory>;

/**
 * A round. Without a played question, name and categories are null: they could give away what
 * an unplayed round is about.
 */
export const HistoryRound = z.object({
  name: z.string().nullable(),
  categories: z.array(HistoryCategory).nullable(),
});
export type HistoryRound = z.infer<typeof HistoryRound>;

export const HistoryStanding = z.object({
  name: z.string(),
  color: z.string(),
  score: z.int(),
  rank: z.int().min(1),
  winner: z.boolean(),
  /** Team members in team mode, otherwise empty. */
  members: z.array(z.string()),
});
export type HistoryStanding = z.infer<typeof HistoryStanding>;

/** A score the host corrected by hand. */
export const HistoryAdjustment = z.object({
  contestant: z.string(),
  color: z.string(),
  delta: z.int(),
});
export type HistoryAdjustment = z.infer<typeof HistoryAdjustment>;

/** GET /api/history/:id */
export const HistoryGame = HistoryEntry.extend({
  standings: z.array(HistoryStanding),
  rounds: z.array(HistoryRound),
  adjustments: z.array(HistoryAdjustment),
});
export type HistoryGame = z.infer<typeof HistoryGame>;

export const HistoryGameResponse = z.object({ game: HistoryGame });
export type HistoryGameResponse = z.infer<typeof HistoryGameResponse>;
