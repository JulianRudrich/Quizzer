import type { QuizDoc } from '@quizzer/shared';
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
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

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type QuizRow = typeof quizzes.$inferSelect;
