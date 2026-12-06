import { createId } from '../ids';
import { applyOp, applyOps, QuizOp, type EditableQuiz } from './ops';

/** Ops the editor sends together; IDs count up per client. */
export interface OpBatch {
  id: number;
  ops: QuizOp[];
}

/** A batch the server applied, as it tells everyone in the quiz room (the author included). */
export interface AppliedBatch {
  version: number;
  /** The ops that took effect; ops whose targets were gone meanwhile are left out. */
  ops: QuizOp[];
  clientId: string;
  batchId: number;
}

/** 'resync': the state no longer fits the server's; load the quiz again and call `reset`. */
export type SyncResult = 'ok' | 'resync';

/**
 * Client side of live editing with several authors. The server applies batches in arrival
 * order, one version each, and tells the whole room; this class keeps the editor consistent
 * with that order:
 *
 * - `confirmed` is the server's quiz at `version`,
 * - pending batches were sent but are not applied yet,
 * - the outbox holds local ops not sent yet (typing is batched),
 * - `view` is confirmed + pending + outbox, which the editor renders.
 *
 * Every applied batch, our own as well, arrives as an `AppliedBatch`, so after all messages
 * are through each author's view equals the server's quiz. After a lost connection the
 * server reports the last batch it applied for this client; later pending batches are sent
 * again under the same IDs, and the server skips any it has handled already. Batches the
 * server refuses are dropped; on errors it cannot answer for, it closes the connection.
 */
export class QuizSyncState {
  readonly clientId: string;
  private confirmedQuiz: EditableQuiz;
  private confirmedVersion: number;
  private pending: OpBatch[] = [];
  private outbox: QuizOp[] = [];
  private nextBatchId = 1;
  private cachedView: EditableQuiz | null = null;

  constructor(quiz: EditableQuiz, version: number, clientId: string = createId()) {
    this.confirmedQuiz = quiz;
    this.confirmedVersion = version;
    this.clientId = clientId;
  }

  get version(): number {
    return this.confirmedVersion;
  }

  get confirmed(): EditableQuiz {
    return this.confirmedQuiz;
  }

  /** What the editor shows: the server's quiz plus all local edits that still apply. */
  get view(): EditableQuiz {
    if (!this.cachedView) {
      let quiz = this.confirmedQuiz;
      for (const op of [...this.pending.flatMap((batch) => batch.ops), ...this.outbox]) {
        const result = applyOp(quiz, op);
        if (result.ok) quiz = result.quiz;
      }
      this.cachedView = quiz;
    }
    return this.cachedView;
  }

  /** Edits exist that the server has not applied yet ("Speichert …"). */
  get dirty(): boolean {
    return this.pending.length > 0 || this.outbox.length > 0;
  }

  get hasOutbox(): boolean {
    return this.outbox.length > 0;
  }

  /** Sent but not applied yet, oldest first; after `reset` these must be sent again. */
  get pendingBatches(): readonly OpBatch[] {
    return this.pending;
  }

  /** A local edit. Returns false (and drops it) if it is invalid or does not fit the view. */
  edit(input: QuizOp): boolean {
    // Parsing gives the op the exact shape the server will see (defaults filled in).
    const parsed = QuizOp.safeParse(input);
    if (!parsed.success) return false;
    const op = parsed.data;
    const result = applyOp(this.view, op);
    if (!result.ok) return false;
    const last = this.outbox.at(-1);
    // Typing produces one op per keystroke; only the latest text of a field needs sending.
    if (last && mergeable(last, op)) this.outbox[this.outbox.length - 1] = mergeOps(last, op);
    else this.outbox.push(op);
    this.cachedView = result.quiz;
    return true;
  }

  /** Moves the outbox into a pending batch for sending; null if there is nothing to send. */
  takeBatch(): OpBatch | null {
    if (this.outbox.length === 0) return null;
    const batch = { id: this.nextBatchId++, ops: this.outbox };
    this.outbox = [];
    this.pending.push(batch);
    return batch;
  }

  /** The server applied a batch: our own (which confirms it) or another author's. */
  applied(batch: AppliedBatch): SyncResult {
    if (batch.version <= this.confirmedVersion) return 'ok';
    if (batch.version !== this.confirmedVersion + 1) return 'resync';
    const result = applyOps(this.confirmedQuiz, batch.ops);
    if (!result.ok) return 'resync';
    if (batch.clientId === this.clientId) {
      const index = this.pending.findIndex((pending) => pending.id === batch.batchId);
      if (index === -1) return 'resync';
      // The server handles a client's batches in order: earlier pending ones were refused
      // (their answers went to a connection that is gone).
      this.pending.splice(0, index + 1);
    }
    this.confirmedQuiz = result.quiz;
    this.confirmedVersion = batch.version;
    this.cachedView = null;
    return 'ok';
  }

  /**
   * The server will not apply this batch: it refused it, or it had handled it before (a batch
   * sent again after a reconnect; had it been applied, we would have heard so first).
   */
  discard(batchId: number): void {
    const index = this.pending.findIndex((pending) => pending.id === batchId);
    if (index === -1) return;
    this.pending.splice(index, 1);
    this.cachedView = null;
  }

  /**
   * Starts over from a freshly loaded quiz (after a reconnect or a `resync`). Batches up to
   * `lastBatchId` are part of it; the later pending ones have to be sent again.
   */
  reset(quiz: EditableQuiz, version: number, lastBatchId: number): void {
    this.confirmedQuiz = quiz;
    this.confirmedVersion = version;
    this.pending = this.pending.filter((batch) => batch.id > lastBatchId);
    this.cachedView = null;
  }
}

function mergeable(a: QuizOp, b: QuizOp): boolean {
  switch (a.type) {
    case 'setQuestion':
      return b.type === 'setQuestion' && a.questionId === b.questionId;
    case 'renameCategory':
      return b.type === 'renameCategory' && a.categoryId === b.categoryId;
    case 'renameRound':
      return b.type === 'renameRound' && a.roundId === b.roundId;
    case 'setRowPoints':
      return b.type === 'setRowPoints' && a.roundId === b.roundId;
    case 'setMeta':
      return b.type === 'setMeta';
    default:
      return false;
  }
}

/** Copies the fields of `b` that are set over `a`. */
function overlay<T extends object>(a: T | undefined, b: T | undefined): T | undefined {
  if (!a || !b) return b ?? a;
  const result = { ...a } as Record<string, unknown>;
  for (const [key, value] of Object.entries(b)) {
    if (value !== undefined) result[key] = value;
  }
  return result as T;
}

/** Later fields win; the sides of a question merge field by field. */
function mergeOps(a: QuizOp, b: QuizOp): QuizOp {
  const merged = overlay(a, b) as QuizOp;
  if (merged.type === 'setQuestion' && a.type === 'setQuestion' && b.type === 'setQuestion') {
    const prompt = overlay(a.prompt, b.prompt);
    const answer = overlay(a.answer, b.answer);
    if (prompt) merged.prompt = prompt;
    if (answer) merged.answer = answer;
  }
  return merged;
}
