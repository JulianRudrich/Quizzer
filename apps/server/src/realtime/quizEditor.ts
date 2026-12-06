import {
  type Ack,
  type EditorFocus,
  type EditorPresence,
  QuizFocusPayload,
  type QuizJoinResult,
  QuizJoinPayload,
  QuizLeavePayload,
  QuizOpsPayload,
  type QuizOpsResult,
  type UserRef,
} from '@quizzer/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { QuizService } from '../quizzes/service';
import type { AppServer, AppSocket } from './io';
import { KeyedMutex } from './mutex';

export const quizRoom = (quizId: string) => `quiz:${quizId}`;

interface Member {
  user: UserRef;
  focus: EditorFocus | null;
  /** When the member joined or last moved focus; the latest focus wins per user. */
  at: number;
}

type Reply<T> = ((result: Ack<T>) => void) | undefined;

function answer<T>(reply: Reply<T>, result: Ack<T>): void {
  if (typeof reply === 'function') reply(result);
}

/**
 * Live editing of quizzes: one Socket.IO room per quiz. Joins, edit batches and access
 * changes of a quiz run one at a time (`KeyedMutex`), so a join sees a consistent snapshot,
 * batches get consecutive versions, and every room member receives the batches in order.
 */
export class QuizEditorHub {
  private readonly mutex = new KeyedMutex();
  /** quizId → socketId → member */
  private readonly members = new Map<string, Map<string, Member>>();

  constructor(
    private readonly io: AppServer,
    private readonly quizzes: QuizService,
    private readonly log: FastifyBaseLogger,
  ) {}

  register(socket: AppSocket): void {
    socket.on('quiz:join', (payload: unknown, reply?: Reply<QuizJoinResult>) => {
      void this.join(socket, payload, reply);
    });
    socket.on('quiz:ops', (payload: unknown, reply?: Reply<QuizOpsResult>) => {
      void this.applyOps(socket, payload, reply);
    });
    socket.on('quiz:focus', (payload: unknown) => this.focus(socket, payload));
    socket.on('quiz:leave', (payload: unknown) => {
      const parsed = QuizLeavePayload.safeParse(payload);
      if (parsed.success) void this.leave(socket, parsed.data.quizId);
    });
    socket.on('disconnect', () => {
      for (const [quizId, members] of this.members) {
        if (members.delete(socket.id)) this.membersChanged(quizId);
      }
    });
  }

  /** The quiz was deleted: everyone's editor closes. */
  async quizDeleted(quizId: string): Promise<void> {
    await this.mutex.run(quizId, async () => {
      this.io.to(quizRoom(quizId)).emit('quiz:closed', { quizId, reason: 'deleted' });
      this.io.in(quizRoom(quizId)).socketsLeave(quizRoom(quizId));
      this.members.delete(quizId);
    });
  }

  /** A co-author was removed (or left): their editors close and get no further edits. */
  async accessRevoked(quizId: string, userId: string): Promise<void> {
    await this.mutex.run(quizId, async () => {
      const sockets = await this.io.in(quizRoom(quizId)).fetchSockets();
      const members = this.members.get(quizId);
      for (const socket of sockets) {
        if (socket.data.user.id !== userId) continue;
        socket.emit('quiz:closed', { quizId, reason: 'revoked' });
        socket.leave(quizRoom(quizId));
        members?.delete(socket.id);
      }
      this.membersChanged(quizId);
    });
  }

  collaboratorsChanged(quizId: string, collaborators: UserRef[]): void {
    this.io.to(quizRoom(quizId)).emit('quiz:collaborators', { quizId, collaborators });
  }

  private async join(socket: AppSocket, payload: unknown, reply: Reply<QuizJoinResult>) {
    const parsed = QuizJoinPayload.safeParse(payload);
    if (!parsed.success) return answer(reply, { ok: false, code: 'INVALID_PAYLOAD' });
    const { quizId, clientId } = parsed.data;
    const user = socket.data.user;
    try {
      await this.mutex.run(quizId, async () => {
        const opened = await this.quizzes.openForEditing(quizId, user.id, clientId);
        if (!opened.ok) return answer(reply, { ok: false, code: opened.code });
        await socket.join(quizRoom(quizId));
        let members = this.members.get(quizId);
        if (!members) this.members.set(quizId, (members = new Map<string, Member>()));
        members.set(socket.id, {
          user: { id: user.id, displayName: user.displayName, avatarUrl: user.avatarUrl },
          focus: null,
          at: Date.now(),
        });
        answer(reply, {
          ok: true,
          data: {
            quiz: opened.quiz,
            lastBatchId: opened.lastBatchId,
            presence: this.presence(quizId),
          },
        });
        this.membersChanged(quizId);
      });
    } catch (err) {
      this.log.error({ err, quizId }, 'opening a quiz for editing failed');
      answer(reply, { ok: false, code: 'INTERNAL' });
    }
  }

  private async applyOps(socket: AppSocket, payload: unknown, reply: Reply<QuizOpsResult>) {
    const parsed = QuizOpsPayload.safeParse(payload);
    if (!parsed.success) return answer(reply, { ok: false, code: 'INVALID_PAYLOAD' });
    const { quizId, clientId, batchId, ops } = parsed.data;
    if (!socket.rooms.has(quizRoom(quizId))) {
      return answer(reply, { ok: false, code: 'FORBIDDEN', message: 'Open the quiz first' });
    }
    const user = socket.data.user;
    try {
      await this.mutex.run(quizId, async () => {
        // An earlier batch of this connection failed; the client resends after reconnecting.
        if (socket.disconnected) return;
        const result = await this.quizzes.applyBatch(quizId, user.id, clientId, batchId, ops);
        switch (result.kind) {
          case 'applied':
            // To the whole room, the author included: that is how editors learn the version.
            this.io.to(quizRoom(quizId)).emit('quiz:ops', {
              quizId,
              version: result.version,
              ops: result.applied,
              clientId,
              batchId,
              by: user.id,
            });
            return answer(reply, { ok: true, data: { version: result.version, duplicate: false } });
          case 'duplicate':
            return answer(reply, { ok: true, data: { version: result.version, duplicate: true } });
          case 'refused':
            if (result.code === 'INVALID_PAYLOAD') {
              this.log.error({ quizId, batchId }, 'edit batch would break the quiz document');
            }
            return answer(reply, { ok: false, code: result.code });
        }
      });
    } catch (err) {
      this.log.error({ err, quizId }, 'applying an edit batch failed');
      // Whether it was applied is unknown to the client: it reconnects, reloads the quiz and
      // resends what is missing (later batches of this connection are skipped above).
      socket.disconnect(true);
    }
  }

  private focus(socket: AppSocket, payload: unknown): void {
    const parsed = QuizFocusPayload.safeParse(payload);
    if (!parsed.success) return;
    const member = this.members.get(parsed.data.quizId)?.get(socket.id);
    if (!member) return;
    member.focus = parsed.data.focus;
    member.at = Date.now();
    this.membersChanged(parsed.data.quizId);
  }

  private async leave(socket: AppSocket, quizId: string): Promise<void> {
    await this.mutex.run(quizId, async () => {
      await socket.leave(quizRoom(quizId));
      if (this.members.get(quizId)?.delete(socket.id)) this.membersChanged(quizId);
    });
  }

  /** One entry per user (several tabs count once), in the order they joined. */
  private presence(quizId: string): EditorPresence[] {
    const byUser = new Map<string, Member>();
    for (const member of this.members.get(quizId)?.values() ?? []) {
      const known = byUser.get(member.user.id);
      if (!known) byUser.set(member.user.id, { ...member });
      else if (member.at > known.at) known.focus = member.focus;
    }
    return [...byUser.values()].map(({ user, focus }) => ({ user, focus }));
  }

  private membersChanged(quizId: string): void {
    const members = this.presence(quizId);
    if (members.length === 0) this.members.delete(quizId);
    this.io.to(quizRoom(quizId)).emit('quiz:presence', { quizId, members });
  }
}
