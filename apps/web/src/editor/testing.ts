import {
  type Ack,
  createDinopardyTemplate,
  type EditorPresence,
  type QuizDetail,
  type QuizJoinResult,
  type UserRef,
} from '@quizzer/shared';

/** Test doubles for the editor; the tests play the server. */

export const QUIZ_ID = '11111111-1111-4111-8111-111111111111';
export const anna: UserRef = { id: 'u-anna', displayName: 'Anna', avatarUrl: null };
export const ben: UserRef = { id: 'u-ben', displayName: 'Ben', avatarUrl: null };

export interface PendingRequest {
  event: string;
  payload: Record<string, unknown>;
  resolve: (ack: Ack<unknown>) => void;
  reject: (error: Error) => void;
}

/** Stands in for the Socket.IO connection. */
export class FakeSocket {
  connected = true;
  readonly requests: PendingRequest[] = [];
  readonly emitted: { event: string; payload: unknown }[] = [];
  private readonly listeners = new Map<string, Set<(payload: never) => void>>();

  on(event: string, listener: (payload: never) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
    return this;
  }

  off(event: string, listener: (payload: never) => void) {
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  emit(event: string, payload: unknown) {
    this.emitted.push({ event, payload });
    return this;
  }

  timeout() {
    return {
      emitWithAck: (event: string, payload: Record<string, unknown>) =>
        new Promise<Ack<unknown>>((resolve, reject) =>
          this.requests.push({ event, payload, resolve, reject }),
        ),
    };
  }

  /** An event from the server. */
  receive(event: string, payload: unknown) {
    for (const listener of this.listeners.get(event) ?? []) {
      (listener as (p: unknown) => void)(payload);
    }
  }

  /** Takes the oldest open request for `event`. */
  take(event: string): PendingRequest {
    const index = this.requests.findIndex((request) => request.event === event);
    if (index === -1) throw new Error(`no ${event} request`);
    return this.requests.splice(index, 1)[0]!;
  }

  has(event: string): boolean {
    return this.requests.some((request) => request.event === event);
  }

  disconnect() {
    this.connected = false;
    this.receive('disconnect', 'transport close');
  }

  reconnect() {
    this.connected = true;
    this.receive('connect', undefined);
  }
}

/** Anna's quiz in the classic format with IDs id0, id1, … (round 1 is id0, its first category id1). */
export function quizDetail(overrides: Partial<QuizDetail> = {}): QuizDetail {
  let next = 0;
  return {
    id: QUIZ_ID,
    title: 'Testquiz',
    description: '',
    owner: anna,
    collaborators: [],
    playable: false,
    updatedAt: new Date(0).toISOString(),
    access: 'owner',
    doc: createDinopardyTemplate(() => `id${next++}`),
    version: 0,
    ...overrides,
  };
}

export function joinAck(
  quiz: QuizDetail = quizDetail(),
  lastBatchId = 0,
  presence: EditorPresence[] = [{ user: anna, focus: null }],
): Ack<QuizJoinResult> {
  return { ok: true, data: { quiz, lastBatchId, presence } };
}
