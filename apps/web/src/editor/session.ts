import {
  createId,
  type EditableQuiz,
  type EditorFocus,
  type EditorPresence,
  type OpBatch,
  type QuizAccess,
  type QuizClosedEvent,
  type QuizCollaboratorsEvent,
  type QuizOp,
  type QuizOpsEvent,
  type QuizPresenceEvent,
  QuizSyncState,
  type UserRef,
} from '@quizzer/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { type AppSocket, request } from '../realtime/socket';

export type SaveState = 'saved' | 'saving' | 'offline';

/** Why the editor cannot be used (any more). */
export type EditorProblem =
  'NOT_FOUND' | 'FORBIDDEN' | 'UNAUTHENTICATED' | QuizClosedEvent['reason'];

export interface EditorState {
  status: 'loading' | 'ready' | 'closed';
  problem: EditorProblem | null;
  quiz: EditableQuiz | null;
  owner: UserRef | null;
  collaborators: UserRef[];
  access: QuizAccess;
  /** Everyone with the quiz open, oneself included. */
  presence: EditorPresence[];
  save: SaveState;
  connected: boolean;
}

export interface SessionOptions {
  /** While typing, a batch goes out at most this often. */
  throttleMs: number;
  /** Wait before opening the quiz again after a failed attempt. */
  retryMs: number;
}

const DEFAULT_OPTIONS: SessionOptions = { throttleMs: 400, retryMs: 2000 };

function sameFocus(a: EditorFocus | null, b: EditorFocus | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * One open quiz editor: the sync state, its Socket.IO conversation and a store for React.
 * `start` and `dispose` may alternate (React StrictMode runs effects twice).
 */
export class QuizEditorSession {
  readonly store: StoreApi<EditorState>;
  readonly clientId = createId();
  private sync: QuizSyncState | null = null;
  private joined = false;
  private joining = false;
  private active = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private focusTarget: EditorFocus | null = null;
  private readonly options: SessionOptions;

  constructor(
    private readonly socket: AppSocket,
    readonly quizId: string,
    options: Partial<SessionOptions> = {},
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.store = createStore<EditorState>()(() => ({
      status: 'loading',
      problem: null,
      quiz: null,
      owner: null,
      collaborators: [],
      access: 'none',
      presence: [],
      save: 'saved',
      connected: socket.connected,
    }));
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.socket.on('connect', this.onConnect);
    this.socket.on('disconnect', this.onDisconnect);
    this.socket.on('connect_error', this.onConnectError);
    this.socket.on('quiz:ops', this.onOps);
    this.socket.on('quiz:presence', this.onPresence);
    this.socket.on('quiz:collaborators', this.onCollaborators);
    this.socket.on('quiz:closed', this.onClosed);
    this.store.setState({ connected: this.socket.connected });
    if (this.socket.connected) void this.join();
  }

  dispose(): void {
    if (!this.active) return;
    // Send what was typed last; the server still applies it after we left.
    this.flushNow();
    this.active = false;
    this.socket.off('connect', this.onConnect);
    this.socket.off('disconnect', this.onDisconnect);
    this.socket.off('connect_error', this.onConnectError);
    this.socket.off('quiz:ops', this.onOps);
    this.socket.off('quiz:presence', this.onPresence);
    this.socket.off('quiz:collaborators', this.onCollaborators);
    this.socket.off('quiz:closed', this.onClosed);
    this.clearTimers();
    if (this.joined && this.socket.connected)
      this.socket.emit('quiz:leave', { quizId: this.quizId });
    this.joined = false;
  }

  /** A local edit; false if it does not fit (e.g. the target was removed meanwhile). */
  edit(op: QuizOp, options: { immediate?: boolean } = {}): boolean {
    if (!this.sync || this.store.getState().status !== 'ready') return false;
    if (!this.sync.edit(op)) return false;
    this.publish();
    if (options.immediate) this.flushNow();
    else this.scheduleFlush();
    return true;
  }

  /** Tells the others what this editor works on. */
  focus(target: EditorFocus | null): void {
    if (sameFocus(target, this.focusTarget)) return;
    this.focusTarget = target;
    if (this.joined && this.socket.connected) {
      this.socket.emit('quiz:focus', { quizId: this.quizId, focus: target });
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushNow();
    }, this.options.throttleMs);
  }

  private flushNow(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.sync || !this.joined || !this.socket.connected) return;
    const batch = this.sync.takeBatch();
    if (batch) void this.send(batch);
  }

  private async send(batch: OpBatch): Promise<void> {
    const sync = this.sync;
    if (!sync) return;
    this.publish();
    try {
      const ack = await request(this.socket, 'quiz:ops', {
        quizId: this.quizId,
        clientId: this.clientId,
        batchId: batch.id,
        ops: batch.ops,
      });
      if (!ack.ok) {
        sync.discard(batch.id);
        if (ack.code === 'FORBIDDEN' || ack.code === 'NOT_FOUND') this.close(ack.code);
      } else if (ack.data.duplicate) {
        sync.discard(batch.id);
      }
    } catch {
      // No answer in time: opening the quiz again tells which batches the server has.
      if (this.active && this.socket.connected) void this.join();
    }
    this.publish();
  }

  private async join(): Promise<void> {
    if (this.joining || !this.active) return;
    this.joining = true;
    try {
      const ack = await request(this.socket, 'quiz:join', {
        quizId: this.quizId,
        clientId: this.clientId,
      });
      if (!this.active) return;
      if (!ack.ok) {
        if (ack.code === 'FORBIDDEN' || ack.code === 'UNAUTHENTICATED') this.close(ack.code);
        // The only invalid part of a join can be the quiz ID (the client ID is our own).
        else if (ack.code === 'NOT_FOUND' || ack.code === 'INVALID_PAYLOAD')
          this.close('NOT_FOUND');
        else this.retryJoin();
        return;
      }
      const { quiz, lastBatchId, presence } = ack.data;
      const editable = { title: quiz.title, description: quiz.description, doc: quiz.doc };
      if (this.sync) this.sync.reset(editable, quiz.version, lastBatchId);
      else this.sync = new QuizSyncState(editable, quiz.version, this.clientId);
      this.joined = true;
      // One update, so the editor never renders "ready" without the quiz.
      this.store.setState({
        status: 'ready',
        problem: null,
        owner: quiz.owner,
        collaborators: quiz.collaborators,
        access: quiz.access,
        presence,
        ...this.snapshot(this.sync),
      });
      if (this.focusTarget) {
        this.socket.emit('quiz:focus', { quizId: this.quizId, focus: this.focusTarget });
      }
      // What the server has not applied yet goes out again (same IDs), then what is new.
      for (const batch of this.sync.pendingBatches) void this.send(batch);
      this.flushNow();
    } catch {
      this.retryJoin();
    } finally {
      this.joining = false;
    }
  }

  private retryJoin(): void {
    if (this.retryTimer || !this.active) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.socket.connected) void this.join();
    }, this.options.retryMs);
  }

  private close(problem: EditorProblem): void {
    this.joined = false;
    this.clearTimers();
    this.store.setState({ status: 'closed', problem });
  }

  private clearTimers(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.flushTimer = null;
    this.retryTimer = null;
  }

  private publish(): void {
    if (this.sync) this.store.setState(this.snapshot(this.sync));
  }

  private snapshot(sync: QuizSyncState): Pick<EditorState, 'quiz' | 'save'> {
    const save: SaveState = !sync.dirty ? 'saved' : this.socket.connected ? 'saving' : 'offline';
    return { quiz: sync.view, save };
  }

  private readonly onConnect = () => {
    this.store.setState({ connected: true });
    void this.join();
  };

  private readonly onDisconnect = () => {
    this.joined = false;
    this.store.setState({ connected: false });
    this.publish();
  };

  private readonly onConnectError = (error: Error) => {
    if (error.message === 'UNAUTHENTICATED') this.close('UNAUTHENTICATED');
  };

  private readonly onOps = (event: QuizOpsEvent) => {
    if (event.quizId !== this.quizId || !this.sync) return;
    if (this.sync.applied(event) === 'resync') void this.join();
    this.publish();
  };

  private readonly onPresence = (event: QuizPresenceEvent) => {
    if (event.quizId === this.quizId) this.store.setState({ presence: event.members });
  };

  private readonly onCollaborators = (event: QuizCollaboratorsEvent) => {
    if (event.quizId === this.quizId) this.store.setState({ collaborators: event.collaborators });
  };

  private readonly onClosed = (event: QuizClosedEvent) => {
    if (event.quizId === this.quizId) this.close(event.reason);
  };
}
