import type { Ack } from '@quizzer/shared';

/** Test double for the Socket.IO connection; the tests play the server. */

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
