import type { GameState } from '@quizzer/engine';
import type { QuizDoc } from '@quizzer/shared';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Discord snowflake, or `dev:<name>` for development logins. */
  discordId: text('discord_id').notNull().unique(),
  username: text('username').notNull(),
  /** Server nickname, falling back to the global Discord display name. */
  displayName: text('display_name').notNull(),
  avatarUrl: text('avatar_url'),
  isAdmin: boolean('is_admin').notNull().default(false),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  lastLoginAt: timestamptz('last_login_at').notNull().defaultNow(),
});

export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the session token; the token itself only ever lives in the cookie. */
    tokenHash: bytea('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    userAgent: text('user_agent'),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
  ],
);

export const quizzes = pgTable(
  'quizzes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    /** The whole quiz document (`QuizDoc`); always read and written as a whole. */
    doc: jsonb('doc').$type<QuizDoc>().notNull(),
    schemaVersion: integer('schema_version').notNull(),
    /** Counts applied edit batches; editors detect missed batches by gaps. */
    version: integer('version').notNull().default(0),
    /** Passes the play check (`validateForPlay` without errors). */
    playable: boolean('playable').notNull().default(false),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
    /** Soft delete: finished games keep showing the quiz in the history. */
    deletedAt: timestamptz('deleted_at'),
  },
  (t) => [index('quizzes_owner_id_idx').on(t.ownerId)],
);

export const quizCollaborators = pgTable(
  'quiz_collaborators',
  {
    quizId: uuid('quiz_id')
      .notNull()
      .references(() => quizzes.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    addedBy: uuid('added_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.quizId, t.userId] }),
    index('quiz_collaborators_user_id_idx').on(t.userId),
  ],
);

/**
 * Last edit batch applied per open editor (client), so batches sent again after a lost
 * connection are not applied twice. Keyed by user as well, so client IDs are meaningless
 * to other users.
 */
export const quizEditClients = pgTable(
  'quiz_edit_clients',
  {
    quizId: uuid('quiz_id')
      .notNull()
      .references(() => quizzes.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    lastBatchId: integer('last_batch_id').notNull(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.quizId, t.userId, t.clientId] }),
    index('quiz_edit_clients_updated_at_idx').on(t.updatedAt),
  ],
);

export const GAME_STATUSES = ['lobby', 'running', 'finished', 'aborted'] as const;
export const GAME_MODES = ['solo', 'teams'] as const;

const openGame = sql`status in ('lobby', 'running')`;

/**
 * One game night. While open (lobby or running), the game room in memory is authoritative and
 * writes its state here (throttled, at once after important steps and on shutdown).
 */
export const games = pgTable(
  'games',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    quizId: uuid('quiz_id').references(() => quizzes.id, { onDelete: 'set null' }),
    /** Who opened the lobby; the quiz's other authors join as co-hosts. */
    hostId: uuid('host_id')
      .notNull()
      .references(() => users.id),
    quizTitle: text('quiz_title').notNull(),
    joinCode: text('join_code').notNull(),
    status: text('status', { enum: GAME_STATUSES }).notNull(),
    /** Solo or teams, as in `state` (for leaderboard filters and the history). */
    mode: text('mode', { enum: GAME_MODES }).notNull().default('solo'),
    /** Counts for leaderboard and history. */
    recorded: boolean('recorded').notNull().default(false),
    /** The quiz as played; taken when the lobby opens and again when the game starts. */
    quizSnapshot: jsonb('quiz_snapshot').$type<QuizDoc>().notNull(),
    /** The engine's `GameState`. */
    state: jsonb('state').$type<GameState>().notNull(),
    /** Revision of `state`, as last sent to the clients. */
    stateRev: integer('state_rev').notNull().default(0),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    startedAt: timestamptz('started_at'),
    endedAt: timestamptz('ended_at'),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    // Codes are unique among open games only; ended games free theirs.
    uniqueIndex('games_open_join_code_idx').on(t.joinCode).where(openGame),
    // One open game per quiz: "open lobby" twice leads to the same game.
    uniqueIndex('games_open_quiz_id_idx').on(t.quizId).where(openGame),
    index('games_status_idx').on(t.status),
    index('games_host_id_idx').on(t.hostId),
    // The history: recorded evenings, newest first.
    index('games_history_idx')
      .on(t.endedAt.desc(), t.id.desc())
      .where(sql`status = 'finished' and recorded`),
    check('games_status_check', sql`status in ('lobby', 'running', 'finished', 'aborted')`),
    check('games_mode_check', sql`mode in ('solo', 'teams')`),
  ],
);

/** Final result per player, written when a game ends (leaderboard and history). */
export const gamePlayers = pgTable(
  'game_players',
  {
    gameId: uuid('game_id')
      .notNull()
      .references(() => games.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Position in the turn order (0-based). */
    seat: integer('seat').notNull(),
    name: text('name').notNull(),
    color: text('color').notNull(),
    teamName: text('team_name'),
    /** Score of the player's contestant (the team score in team mode). */
    finalScore: integer('final_score').notNull(),
    /** null for players who did not take part in any question. */
    rank: integer('rank'),
    isWinner: boolean('is_winner').notNull(),
    participated: boolean('participated').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.gameId, t.userId] }),
    index('game_players_user_id_idx').on(t.userId),
  ],
);

export const MEDIA_KINDS = ['image', 'audio', 'video'] as const;
export const MEDIA_STATUSES = ['processing', 'ready', 'failed'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];
export type MediaStatusValue = (typeof MEDIA_STATUSES)[number];

/** A processed file on disk: `<MEDIA_DIR>/<media id>/<file>`. */
export interface MediaFile {
  file: string;
  mime: string;
  bytes: number;
}

/** Variants by name: `main` (what is played or shown), `thumb`, `poster` (videos). */
export type MediaVariants = Partial<Record<'main' | 'thumb' | 'poster', MediaFile>>;

/**
 * An uploaded file. The upload is checked and probed right away and processed in the
 * background (status `processing`); only processed variants are kept, never the original.
 */
export const media = pgTable(
  'media',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: MEDIA_KINDS }).notNull(),
    status: text('status', { enum: MEDIA_STATUSES }).notNull(),
    /** File name as uploaded; shown in the editor only, never to players. */
    name: text('name').notNull().default(''),
    /** Type of the upload, detected from its content. */
    sourceMime: text('source_mime').notNull(),
    /** SHA-256 of the upload (hex): the same file uploaded again by its owner is reused. */
    sha256: text('sha256').notNull(),
    /** Bytes on disk (the upload while processing, then the variants); counts for the quota. */
    sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
    durationMs: integer('duration_ms'),
    width: integer('width'),
    height: integer('height'),
    variants: jsonb('variants').$type<MediaVariants>().notNull().default({}),
    /** Why processing failed (for the editor). */
    error: text('error'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('media_owner_sha256_idx').on(t.ownerId, t.sha256),
    index('media_status_idx').on(t.status),
    check('media_kind_check', sql`kind in ('image', 'audio', 'video')`),
    check('media_status_check', sql`status in ('processing', 'ready', 'failed')`),
  ],
);

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type QuizRow = typeof quizzes.$inferSelect;
export type GameRow = typeof games.$inferSelect;
export type MediaRow = typeof media.$inferSelect;
