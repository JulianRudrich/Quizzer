import { randomInt } from 'node:crypto';
import {
  activePlayers,
  computePlayerResults,
  createGame,
  type GameState,
  type MediaInfo,
} from '@quizzer/engine';
import {
  createJoinCode,
  docMediaIds,
  type GameStatus,
  type GameSummary,
  QuizDoc,
  validateForPlay,
} from '@quizzer/shared';
import { and, desc, eq, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { gamePlayers, games, quizCollaborators, quizzes, users } from '../db/schema';
import { mediaInfo, mediaStatuses } from '../media/statuses';

export type CreateGameResult =
  | { ok: true; game: GameSummary; created: boolean }
  | { ok: false; code: 'NOT_FOUND' | 'FORBIDDEN' | 'NOT_PLAYABLE' };

/** An open game as the game room needs it. */
export interface StoredGame {
  id: string;
  quizId: string | null;
  hostId: string;
  quizTitle: string;
  code: string;
  quiz: QuizDoc;
  /** Durations of the quiz's files (clip ends). */
  media: MediaInfo;
  state: GameState;
  rev: number;
}

/** What a game room writes back. */
export interface GameSnapshot {
  state: GameState;
  rev: number;
  /** A refreshed quiz (when the game starts). */
  quiz?: { doc: QuizDoc; title: string };
}

export type PlayableQuiz =
  | { ok: true; doc: QuizDoc; title: string; media: MediaInfo }
  | { ok: false; code: 'NOT_PLAYABLE' }
  /** Deleted in the meantime: the game keeps its snapshot. */
  | null;

const OPEN_STATUSES = ['lobby', 'running'] as const;
const isOpen = inArray(games.status, OPEN_STATUSES);

/** Unique indexes `create` can run into. */
const JOIN_CODE_INDEX = 'games_open_join_code_idx';
const OPEN_QUIZ_INDEX = 'games_open_quiz_id_idx';

/** Name of the violated unique constraint, if `err` is one (drizzle wraps driver errors). */
function uniqueViolation(err: unknown): string | null {
  for (let current = err; current instanceof Error; current = current.cause) {
    const pgError = current as Error & { code?: unknown; constraint_name?: unknown };
    if (pgError.code === '23505') {
      return typeof pgError.constraint_name === 'string' ? pgError.constraint_name : '';
    }
  }
  return null;
}

const toDate = (ms: number | null) => (ms === null ? null : new Date(ms));

const summaryColumns = {
  id: games.id,
  code: games.joinCode,
  quizTitle: games.quizTitle,
  status: games.status,
  state: games.state,
  createdAt: games.createdAt,
  host: { id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl },
};

interface SummaryRow {
  id: string;
  code: string;
  quizTitle: string;
  status: GameStatus;
  state: GameState;
  createdAt: Date;
  host: GameSummary['host'];
}

function toSummary(row: SummaryRow): GameSummary {
  return {
    id: row.id,
    code: row.code,
    quizTitle: row.quizTitle,
    status: row.status,
    host: row.host,
    players: activePlayers(row.state).length,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Games in the database: lobbies, snapshots of running games and results. */
export class GameService {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date,
  ) {}

  /**
   * Opens a lobby for a quiz of the caller. If the quiz already has an open game, that one is
   * returned instead (`created: false`), so co-authors end up in the same game.
   */
  async create(userId: string, quizId: string): Promise<CreateGameResult> {
    const [quiz] = await this.db
      .select({ ownerId: quizzes.ownerId, title: quizzes.title, doc: quizzes.doc })
      .from(quizzes)
      .where(and(eq(quizzes.id, quizId), isNull(quizzes.deletedAt)));
    if (!quiz) return { ok: false, code: 'NOT_FOUND' };
    if (!(await this.isAuthor(quizId, userId))) return { ok: false, code: 'FORBIDDEN' };

    const existing = await this.openGameOfQuiz(quizId);
    if (existing) return { ok: true, game: existing, created: false };
    const doc = QuizDoc.parse(quiz.doc);
    const media = await mediaStatuses(this.db, docMediaIds(doc));
    if (validateForPlay(doc, media).errors.length > 0) return { ok: false, code: 'NOT_PLAYABLE' };

    const now = this.now();
    const state = createGame({ seed: randomInt(2 ** 32), now: now.getTime() });
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const [row] = await this.db
          .insert(games)
          .values({
            quizId,
            hostId: userId,
            quizTitle: quiz.title.trim(),
            joinCode: createJoinCode(),
            status: state.status,
            quizSnapshot: doc,
            state,
            createdAt: now,
            updatedAt: now,
          })
          .returning({ id: games.id });
        const game = row && (await this.summary(row.id));
        if (!game) throw new Error('game insert returned no row');
        return { ok: true, game, created: true };
      } catch (err) {
        const constraint = uniqueViolation(err);
        if (constraint === OPEN_QUIZ_INDEX) {
          // Another author opened a lobby at the same moment.
          const game = await this.openGameOfQuiz(quizId);
          if (game) return { ok: true, game, created: false };
        } else if (constraint !== JOIN_CODE_INDEX) {
          throw err;
        }
      }
    }
    throw new Error('no free join code found');
  }

  /** Open games (lobby or running), newest first. */
  async listOpen(): Promise<GameSummary[]> {
    const rows = await this.db
      .select(summaryColumns)
      .from(games)
      .innerJoin(users, eq(users.id, games.hostId))
      .where(isOpen)
      .orderBy(desc(games.createdAt));
    return rows.map(toSummary);
  }

  /**
   * The game a join code belongs to: the open game holding it, otherwise the latest ended game
   * that had it (so a reload after the end still shows the result).
   */
  async findByCode(code: string): Promise<string | null> {
    const [row] = await this.db
      .select({ id: games.id })
      .from(games)
      .where(eq(games.joinCode, code))
      .orderBy(desc(sql`${games.status} in ('lobby', 'running')`), desc(games.createdAt))
      .limit(1);
    return row?.id ?? null;
  }

  async load(gameId: string): Promise<StoredGame | null> {
    const [row] = await this.db.select().from(games).where(eq(games.id, gameId));
    if (!row) return null;
    const quiz = QuizDoc.parse(row.quizSnapshot);
    return {
      id: row.id,
      quizId: row.quizId,
      hostId: row.hostId,
      quizTitle: row.quizTitle,
      code: row.joinCode,
      quiz,
      media: mediaInfo(await mediaStatuses(this.db, docMediaIds(quiz))),
      state: row.state,
      rev: row.stateRev,
    };
  }

  /** Hosts are whoever opened the game and the quiz's authors. */
  async isHost(game: Pick<StoredGame, 'hostId' | 'quizId'>, userId: string): Promise<boolean> {
    if (game.hostId === userId) return true;
    return game.quizId !== null && (await this.isAuthor(game.quizId, userId));
  }

  /** The quiz's current version for a game about to start. */
  async playableQuiz(quizId: string | null): Promise<PlayableQuiz> {
    if (quizId === null) return null;
    const [row] = await this.db
      .select({ title: quizzes.title, doc: quizzes.doc })
      .from(quizzes)
      .where(and(eq(quizzes.id, quizId), isNull(quizzes.deletedAt)));
    if (!row) return null;
    const doc = QuizDoc.parse(row.doc);
    const media = await mediaStatuses(this.db, docMediaIds(doc));
    if (validateForPlay(doc, media).errors.length > 0) return { ok: false, code: 'NOT_PLAYABLE' };
    return { ok: true, doc, title: row.title.trim(), media: mediaInfo(media) };
  }

  /** Writes a game room's state; once the game is over, together with the results. */
  async save(gameId: string, snapshot: GameSnapshot): Promise<void> {
    const { state, rev, quiz } = snapshot;
    const ended = state.status === 'finished' || state.status === 'aborted';
    await this.db.transaction(async (tx) => {
      await tx
        .update(games)
        .set({
          state,
          stateRev: rev,
          status: state.status,
          mode: state.mode,
          recorded: state.recorded,
          startedAt: toDate(state.startedAt),
          endedAt: toDate(state.endedAt),
          updatedAt: this.now(),
          ...(quiz ? { quizSnapshot: quiz.doc, quizTitle: quiz.title } : {}),
        })
        .where(eq(games.id, gameId));
      if (!ended) return;
      const results = computePlayerResults(state);
      await tx.delete(gamePlayers).where(eq(gamePlayers.gameId, gameId));
      if (results.length === 0) return;
      await tx.insert(gamePlayers).values(
        results.map((result, seat) => ({
          gameId,
          userId: result.playerId,
          seat,
          name: result.name,
          color: result.color,
          teamName: result.teamName,
          finalScore: result.score,
          rank: result.rank,
          isWinner: result.winner,
          participated: result.participated,
        })),
      );
    });
  }

  /** Open games without any change since `before` (abandoned lobbies and evenings). */
  async staleOpenGames(before: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: games.id })
      .from(games)
      .where(and(isOpen, lt(games.updatedAt, before)));
    return rows.map((row) => row.id);
  }

  private async summary(gameId: string): Promise<GameSummary | null> {
    const [row] = await this.db
      .select(summaryColumns)
      .from(games)
      .innerJoin(users, eq(users.id, games.hostId))
      .where(eq(games.id, gameId));
    return row ? toSummary(row) : null;
  }

  private async openGameOfQuiz(quizId: string): Promise<GameSummary | null> {
    const [row] = await this.db
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.quizId, quizId), isOpen));
    return row ? this.summary(row.id) : null;
  }

  private async isAuthor(quizId: string, userId: string): Promise<boolean> {
    const [quiz] = await this.db
      .select({ ownerId: quizzes.ownerId })
      .from(quizzes)
      .where(eq(quizzes.id, quizId));
    if (!quiz) return false;
    if (quiz.ownerId === userId) return true;
    const [collaborator] = await this.db
      .select({ userId: quizCollaborators.userId })
      .from(quizCollaborators)
      .where(and(eq(quizCollaborators.quizId, quizId), eq(quizCollaborators.userId, userId)));
    return collaborator !== undefined;
  }
}
