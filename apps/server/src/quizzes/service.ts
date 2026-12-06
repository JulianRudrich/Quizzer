import {
  applyOpsLenient,
  createDinopardyTemplate,
  type EditableQuiz,
  QUIZ_SCHEMA_VERSION,
  type QuizAccess,
  type QuizDetail,
  QuizDoc,
  type QuizOp,
  type QuizSummary,
  type UserRef,
  validateForPlay,
} from '@quizzer/shared';
import { and, asc, desc, eq, inArray, isNull, lt } from 'drizzle-orm';
import type { Db } from '../db/client';
import { quizCollaborators, quizEditClients, quizzes, users } from '../db/schema';

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export type QuizError = 'NOT_FOUND' | 'FORBIDDEN';

export type BatchResult =
  | { kind: 'applied'; version: number; applied: QuizOp[] }
  /** Applied before (sent again after a lost connection). */
  | { kind: 'duplicate'; version: number }
  | { kind: 'refused'; code: QuizError | 'INVALID_PAYLOAD' };

export type CollaboratorResult =
  | { ok: true; collaborators: UserRef[] }
  | { ok: false; code: QuizError | 'IS_OWNER' | 'USER_NOT_FOUND' };

const userRef = { id: users.id, displayName: users.displayName, avatarUrl: users.avatarUrl };

const summaryColumns = {
  id: quizzes.id,
  ownerId: quizzes.ownerId,
  title: quizzes.title,
  description: quizzes.description,
  playable: quizzes.playable,
  updatedAt: quizzes.updatedAt,
};

interface SummaryRow {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  playable: boolean;
  updatedAt: Date;
}

function accessOf(ownerId: string, collaborators: readonly UserRef[], userId: string): QuizAccess {
  if (ownerId === userId) return 'owner';
  return collaborators.some((c) => c.id === userId) ? 'editor' : 'none';
}

function toSummary(
  row: SummaryRow,
  owner: UserRef,
  collaborators: UserRef[],
  userId: string,
): QuizSummary {
  return {
    id: row.id,
    title: row.title.trim(),
    description: row.description,
    owner,
    collaborators,
    playable: row.playable,
    updatedAt: row.updatedAt.toISOString(),
    access: accessOf(row.ownerId, collaborators, userId),
  };
}

function isPlayable(doc: QuizDoc): boolean {
  // Media statuses join the check once quizzes can contain uploads.
  return validateForPlay(doc).errors.length === 0;
}

/** Quizzes, their authors and edits; every method checks the caller's rights itself. */
export class QuizService {
  constructor(
    private readonly db: Db,
    private readonly now: () => Date,
  ) {}

  /** Every quiz of the server, most recently changed first; content only for authors. */
  async list(userId: string): Promise<QuizSummary[]> {
    const rows = await this.db
      .select({ quiz: summaryColumns, owner: userRef })
      .from(quizzes)
      .innerJoin(users, eq(users.id, quizzes.ownerId))
      .where(isNull(quizzes.deletedAt))
      .orderBy(desc(quizzes.updatedAt));
    const collaborators = await this.collaboratorsOf(rows.map((row) => row.quiz.id));
    return rows.map((row) =>
      toSummary(row.quiz, row.owner, collaborators.get(row.quiz.id) ?? [], userId),
    );
  }

  async create(userId: string, title: string): Promise<QuizSummary> {
    const doc = createDinopardyTemplate();
    const now = this.now();
    const [row] = await this.db
      .insert(quizzes)
      .values({
        ownerId: userId,
        title,
        doc,
        schemaVersion: QUIZ_SCHEMA_VERSION,
        playable: isPlayable(doc),
        createdAt: now,
        updatedAt: now,
      })
      .returning(summaryColumns);
    const [owner] = await this.db.select(userRef).from(users).where(eq(users.id, userId));
    if (!row || !owner) throw new Error('quiz insert returned no row');
    return toSummary(row, owner, [], userId);
  }

  /** The whole quiz for one of its authors, and the last batch applied for their editor. */
  async openForEditing(
    quizId: string,
    userId: string,
    clientId: string,
  ): Promise<{ ok: true; quiz: QuizDetail; lastBatchId: number } | { ok: false; code: QuizError }> {
    const [row] = await this.db
      .select({
        quiz: { ...summaryColumns, doc: quizzes.doc, version: quizzes.version },
        owner: userRef,
      })
      .from(quizzes)
      .innerJoin(users, eq(users.id, quizzes.ownerId))
      .where(and(eq(quizzes.id, quizId), isNull(quizzes.deletedAt)));
    if (!row) return { ok: false, code: 'NOT_FOUND' };
    const collaborators = (await this.collaboratorsOf([quizId])).get(quizId) ?? [];
    const summary = toSummary(row.quiz, row.owner, collaborators, userId);
    if (summary.access === 'none') return { ok: false, code: 'FORBIDDEN' };

    const [client] = await this.db
      .select({ lastBatchId: quizEditClients.lastBatchId })
      .from(quizEditClients)
      .where(
        and(
          eq(quizEditClients.quizId, quizId),
          eq(quizEditClients.userId, userId),
          eq(quizEditClients.clientId, clientId),
        ),
      );
    return {
      ok: true,
      // The editor edits the stored title as it is (including a trailing space being typed).
      quiz: {
        ...summary,
        title: row.quiz.title,
        doc: QuizDoc.parse(row.quiz.doc),
        version: row.quiz.version,
      },
      lastBatchId: client?.lastBatchId ?? 0,
    };
  }

  /**
   * Applies an edit batch: in one transaction with the quiz row locked, so batches get
   * consecutive versions. Ops that no longer fit (concurrent edits) are skipped.
   */
  async applyBatch(
    quizId: string,
    userId: string,
    clientId: string,
    batchId: number,
    ops: readonly QuizOp[],
  ): Promise<BatchResult> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          ownerId: quizzes.ownerId,
          title: quizzes.title,
          description: quizzes.description,
          doc: quizzes.doc,
          version: quizzes.version,
        })
        .from(quizzes)
        .where(and(eq(quizzes.id, quizId), isNull(quizzes.deletedAt)))
        .for('update');
      if (!row) return { kind: 'refused', code: 'NOT_FOUND' };
      if (row.ownerId !== userId && !(await this.isCollaborator(tx, quizId, userId))) {
        return { kind: 'refused', code: 'FORBIDDEN' };
      }

      const clientKey = and(
        eq(quizEditClients.quizId, quizId),
        eq(quizEditClients.userId, userId),
        eq(quizEditClients.clientId, clientId),
      );
      const [client] = await tx
        .select({ lastBatchId: quizEditClients.lastBatchId })
        .from(quizEditClients)
        .where(clientKey);
      if (client && batchId <= client.lastBatchId) {
        return { kind: 'duplicate', version: row.version };
      }

      const current: EditableQuiz = {
        title: row.title,
        description: row.description,
        doc: QuizDoc.parse(row.doc),
      };
      const { quiz, applied } = applyOpsLenient(current, ops);
      // Ops keep the document valid by construction; this guards the stored data anyway.
      if (!QuizDoc.safeParse(quiz.doc).success) return { kind: 'refused', code: 'INVALID_PAYLOAD' };

      const now = this.now();
      const version = row.version + 1;
      await tx
        .update(quizzes)
        .set({
          title: quiz.title,
          description: quiz.description,
          doc: quiz.doc,
          version,
          playable: isPlayable(quiz.doc),
          updatedAt: now,
        })
        .where(eq(quizzes.id, quizId));
      await tx
        .insert(quizEditClients)
        .values({ quizId, userId, clientId, lastBatchId: batchId, updatedAt: now })
        .onConflictDoUpdate({
          target: [quizEditClients.quizId, quizEditClients.userId, quizEditClients.clientId],
          set: { lastBatchId: batchId, updatedAt: now },
        });
      return { kind: 'applied', version, applied };
    });
  }

  /** Soft delete; only the owner may. */
  async remove(
    quizId: string,
    userId: string,
  ): Promise<{ ok: true } | { ok: false; code: QuizError }> {
    const ownerId = await this.ownerOf(quizId);
    if (ownerId === null) return { ok: false, code: 'NOT_FOUND' };
    if (ownerId !== userId) return { ok: false, code: 'FORBIDDEN' };
    await this.db.update(quizzes).set({ deletedAt: this.now() }).where(eq(quizzes.id, quizId));
    return { ok: true };
  }

  /** Only the owner adds co-authors. */
  async addCollaborator(
    quizId: string,
    actorId: string,
    userId: string,
  ): Promise<CollaboratorResult> {
    const ownerId = await this.ownerOf(quizId);
    if (ownerId === null) return { ok: false, code: 'NOT_FOUND' };
    if (ownerId !== actorId) return { ok: false, code: 'FORBIDDEN' };
    if (userId === ownerId) return { ok: false, code: 'IS_OWNER' };
    const [user] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!user) return { ok: false, code: 'USER_NOT_FOUND' };
    await this.db
      .insert(quizCollaborators)
      .values({ quizId, userId, addedBy: actorId, createdAt: this.now() })
      .onConflictDoNothing();
    return { ok: true, collaborators: await this.collaboratorList(quizId) };
  }

  /** The owner removes co-authors; a co-author may leave on their own. */
  async removeCollaborator(
    quizId: string,
    actorId: string,
    userId: string,
  ): Promise<CollaboratorResult> {
    const ownerId = await this.ownerOf(quizId);
    if (ownerId === null) return { ok: false, code: 'NOT_FOUND' };
    if (ownerId !== actorId && userId !== actorId) return { ok: false, code: 'FORBIDDEN' };
    await this.db
      .delete(quizCollaborators)
      .where(and(eq(quizCollaborators.quizId, quizId), eq(quizCollaborators.userId, userId)));
    return { ok: true, collaborators: await this.collaboratorList(quizId) };
  }

  /** Everyone who has logged in, for picking co-authors. */
  async users(): Promise<UserRef[]> {
    return this.db.select(userRef).from(users).orderBy(asc(users.displayName));
  }

  /** Deduplication state of editors that have been closed for long. */
  async purgeEditClients(before: Date): Promise<number> {
    const removed = await this.db
      .delete(quizEditClients)
      .where(lt(quizEditClients.updatedAt, before))
      .returning({ quizId: quizEditClients.quizId });
    return removed.length;
  }

  private async ownerOf(quizId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ ownerId: quizzes.ownerId })
      .from(quizzes)
      .where(and(eq(quizzes.id, quizId), isNull(quizzes.deletedAt)));
    return row?.ownerId ?? null;
  }

  private async isCollaborator(tx: Tx, quizId: string, userId: string): Promise<boolean> {
    const [row] = await tx
      .select({ userId: quizCollaborators.userId })
      .from(quizCollaborators)
      .where(and(eq(quizCollaborators.quizId, quizId), eq(quizCollaborators.userId, userId)));
    return row !== undefined;
  }

  private async collaboratorList(quizId: string): Promise<UserRef[]> {
    return (await this.collaboratorsOf([quizId])).get(quizId) ?? [];
  }

  private async collaboratorsOf(quizIds: string[]): Promise<Map<string, UserRef[]>> {
    const byQuiz = new Map<string, UserRef[]>();
    if (quizIds.length === 0) return byQuiz;
    const rows = await this.db
      .select({ quizId: quizCollaborators.quizId, user: userRef })
      .from(quizCollaborators)
      .innerJoin(users, eq(users.id, quizCollaborators.userId))
      .where(inArray(quizCollaborators.quizId, quizIds))
      .orderBy(asc(quizCollaborators.createdAt));
    for (const row of rows) {
      const list = byQuiz.get(row.quizId) ?? [];
      list.push(row.user);
      byQuiz.set(row.quizId, list);
    }
    return byQuiz;
  }
}
