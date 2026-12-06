import { and, eq, gt, lt } from 'drizzle-orm';
import type { Db } from '../db/client';
import { sessions, users } from '../db/schema';
import { hashToken, isWellFormedToken, newToken } from './tokens';

export interface SessionUser {
  id: string;
  discordId: string;
  displayName: string;
  avatarUrl: string | null;
  isAdmin: boolean;
}

export interface ResolvedSession {
  user: SessionUser;
  tokenHash: Buffer;
  expiresAt: Date;
  /** The expiry was pushed forward; the cookie should be re-sent. */
  refreshed: boolean;
}

/** Sliding expiry is only written back once per hour to keep requests read-only. */
const REFRESH_AFTER_MS = 60 * 60 * 1000;

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly ttlMs: number,
  ) {}

  async create(userId: string, userAgent: string | undefined, now: Date) {
    const token = newToken();
    const expiresAt = new Date(now.getTime() + this.ttlMs);
    await this.db.insert(sessions).values({
      tokenHash: hashToken(token),
      userId,
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
      userAgent: userAgent?.slice(0, 300) ?? null,
    });
    return { token, expiresAt };
  }

  async resolve(token: string, now: Date): Promise<ResolvedSession | null> {
    if (!isWellFormedToken(token)) return null;
    const tokenHash = hashToken(token);
    const [row] = await this.db
      .select({
        user: {
          id: users.id,
          discordId: users.discordId,
          displayName: users.displayName,
          avatarUrl: users.avatarUrl,
          isAdmin: users.isAdmin,
        },
        expiresAt: sessions.expiresAt,
        lastSeenAt: sessions.lastSeenAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);
    if (!row) return null;

    if (now.getTime() - row.lastSeenAt.getTime() < REFRESH_AFTER_MS) {
      return { user: row.user, tokenHash, expiresAt: row.expiresAt, refreshed: false };
    }
    const expiresAt = new Date(now.getTime() + this.ttlMs);
    await this.db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt })
      .where(eq(sessions.tokenHash, tokenHash));
    return { user: row.user, tokenHash, expiresAt, refreshed: true };
  }

  async revoke(tokenHash: Buffer) {
    await this.db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
  }

  async revokeAllForUser(userId: string) {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async purgeExpired(now: Date): Promise<number> {
    const removed = await this.db
      .delete(sessions)
      .where(lt(sessions.expiresAt, now))
      .returning({ tokenHash: sessions.tokenHash });
    return removed.length;
  }
}
