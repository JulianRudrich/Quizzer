import { projectHistory } from '@quizzer/engine';
import {
  docMediaIds,
  type GameMode,
  type HistoryEntry,
  type HistoryGame,
  type HistoryListQuery,
  type HistoryListResponse,
  type LeaderboardQuery,
  type LeaderboardResponse,
  QuizDoc,
  type StatsMode,
  type StatsPeriod,
  type UserRef,
} from '@quizzer/shared';
import { and, desc, eq, gte, inArray, isNotNull, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { gamePlayers, games, users } from '../db/schema';
import type { MediaSigner } from '../media/signing';
import { isMediaId, mediaInfo, mediaStatuses } from '../media/statuses';

/** "This year" starts on 1 January in this zone; the group plays in Germany. */
export const STATS_TIME_ZONE = 'Europe/Berlin';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Leaderboard and history count only these games. */
const counted = and(eq(games.status, 'finished'), eq(games.recorded, true));

/** Sorts names the way people read them (umlauts next to their letters, case ignored). */
const byName = new Intl.Collator('de', { sensitivity: 'base' });

/** Competition ranking (1, 1, 3, …) of rows already in order; `same` compares neighbours. */
function ranked<T>(rows: T[], same: (a: T, b: T) => boolean): (T & { rank: number })[] {
  return rows.map((row, index) => {
    let first = index;
    while (first > 0 && same(rows[first - 1]!, row)) first--;
    return { ...row, rank: first + 1 };
  });
}

interface EntryRow {
  id: string;
  quizTitle: string;
  mode: GameMode;
  startedAt: Date | null;
  endedAt: Date | null;
  host: UserRef;
}

const entryColumns = {
  id: games.id,
  quizTitle: games.quizTitle,
  mode: games.mode,
  startedAt: games.startedAt,
  endedAt: games.endedAt,
  host: { id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl },
};

/** `<endedAt ISO>_<game id>`: where the next page of the history starts. */
function cursorOf(row: EntryRow): string {
  return `${row.endedAt!.toISOString()}_${row.id}`;
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)_([0-9a-f-]{36})$/;

function parseCursor(cursor: string): { endedAt: string; id: string } | null {
  const match = CURSOR.exec(cursor);
  if (!match || !isMediaId(match[2]!) || Number.isNaN(Date.parse(match[1]!))) return null;
  return { endedAt: match[1]!, id: match[2]! };
}

/** Leaderboard and history from the results the game rooms write when a game ends. */
export class StatsService {
  constructor(
    private readonly db: Db,
    private readonly signer: MediaSigner,
    private readonly now: () => Date,
  ) {}

  async leaderboard({ period, mode }: LeaderboardQuery): Promise<LeaderboardResponse> {
    const filter = and(counted, this.periodFilter(period), modeFilter(mode));
    const players = await this.db
      .select({
        user: { id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl },
        games: sql<number>`count(*)::int`,
        wins: sql<number>`(count(*) filter (where ${gamePlayers.isWinner}))::int`,
        points: sql<number>`coalesce(sum(${gamePlayers.finalScore}), 0)::int`,
        best: sql<number>`max(${gamePlayers.finalScore})::int`,
      })
      .from(gamePlayers)
      .innerJoin(games, eq(games.id, gamePlayers.gameId))
      .innerJoin(users, eq(users.id, gamePlayers.userId))
      .where(and(filter, eq(gamePlayers.participated, true)))
      .groupBy(users.id);
    const quizmasters = await this.db
      .select({
        user: { id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl },
        hosted: sql<number>`count(*)::int`,
      })
      .from(games)
      .innerJoin(users, eq(users.id, games.hostId))
      .where(filter)
      .groupBy(users.id);

    const byUser = (a: { user: UserRef }, b: { user: UserRef }) =>
      byName.compare(a.user.displayName, b.user.displayName) || a.user.id.localeCompare(b.user.id);
    players.sort((a, b) => b.wins - a.wins || b.games - a.games || byUser(a, b));
    quizmasters.sort((a, b) => b.hosted - a.hosted || byUser(a, b));
    return {
      players: ranked(players, (a, b) => a.wins === b.wins && a.games === b.games),
      quizmasters: ranked(quizmasters, (a, b) => a.hosted === b.hosted),
    };
  }

  /** A page of recorded evenings, newest first; null for a cursor that is not one. */
  async history({ before, limit }: HistoryListQuery): Promise<HistoryListResponse | null> {
    let after: SQL | undefined;
    if (before !== undefined) {
      const cursor = parseCursor(before);
      if (!cursor) return null;
      after = sql`(${games.endedAt}, ${games.id}) < (${cursor.endedAt}::timestamptz, ${cursor.id}::uuid)`;
    }
    const rows = await this.db
      .select(entryColumns)
      .from(games)
      .innerJoin(users, eq(users.id, games.hostId))
      .where(and(counted, isNotNull(games.endedAt), after))
      .orderBy(desc(games.endedAt), desc(games.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      games: await this.entries(page),
      next: rows.length > limit && last ? cursorOf(last) : null,
    };
  }

  /** The report of one recorded evening, or null when there is none to show. */
  async game(gameId: string): Promise<HistoryGame | null> {
    if (!isMediaId(gameId)) return null;
    const [row] = await this.db
      .select({ ...entryColumns, state: games.state, quiz: games.quizSnapshot })
      .from(games)
      .innerJoin(users, eq(users.id, games.hostId))
      .where(and(eq(games.id, gameId), counted, isNotNull(games.endedAt)));
    if (!row) return null;
    const [entry] = await this.entries([row]);
    const quiz = QuizDoc.parse(row.quiz);
    const statuses = await mediaStatuses(this.db, docMediaIds(quiz));
    const nowMs = this.now().getTime();
    const report = projectHistory(row.state, {
      quiz,
      media: mediaInfo(statuses),
      mediaUrl: (mediaId, variant) =>
        statuses[mediaId]?.status === 'ready' ? this.signer.urlFor(mediaId, variant, nowMs) : null,
    });
    return { ...entry!, ...report };
  }

  /** List entries with player counts and winners. */
  private async entries(rows: EntryRow[]): Promise<HistoryEntry[]> {
    const ids = rows.map((row) => row.id);
    const players =
      ids.length === 0
        ? []
        : await this.db
            .select({
              gameId: gamePlayers.gameId,
              name: gamePlayers.name,
              teamName: gamePlayers.teamName,
              isWinner: gamePlayers.isWinner,
              participated: gamePlayers.participated,
            })
            .from(gamePlayers)
            .where(inArray(gamePlayers.gameId, ids))
            .orderBy(gamePlayers.gameId, gamePlayers.seat);
    return rows.map((row) => {
      const own = players.filter((player) => player.gameId === row.id);
      const winners = own
        .filter((player) => player.isWinner)
        .map((player) => (row.mode === 'teams' ? (player.teamName ?? player.name) : player.name));
      return {
        id: row.id,
        quizTitle: row.quizTitle,
        host: row.host,
        mode: row.mode,
        startedAt: row.startedAt?.toISOString() ?? null,
        endedAt: row.endedAt!.toISOString(),
        players: own.filter((player) => player.participated).length,
        winners: [...new Set(winners)],
      };
    });
  }

  private periodFilter(period: StatsPeriod): SQL | undefined {
    const now = this.now();
    switch (period) {
      case 'all':
        return undefined;
      case 'year':
        return sql`${games.endedAt} >= date_trunc('year', ${now.toISOString()}::timestamptz, ${STATS_TIME_ZONE})`;
      case '90d':
        return gte(games.endedAt, new Date(now.getTime() - 90 * DAY_MS));
    }
  }
}

function modeFilter(mode: StatsMode): SQL | undefined {
  return mode === 'all' ? undefined : eq(games.mode, mode);
}
