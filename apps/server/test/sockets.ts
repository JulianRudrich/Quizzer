import type { AddressInfo } from 'node:net';
import type { ClientToServerEvents, ServerToClientEvents } from '@quizzer/shared';
import { io as connect, type Socket } from 'socket.io-client';
import type { App } from '../src/app';
import type { TestUser } from './helpers';

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
export type EventPayload<E extends keyof ServerToClientEvents> = Parameters<
  ServerToClientEvents[E]
>[0];

/** Socket.IO clients against a listening test app; `closeAll` after each test. */
export class SocketPool {
  private readonly sockets: ClientSocket[] = [];

  constructor(private readonly app: () => App) {}

  open(headers: Record<string, string>, auth?: { token: string }): ClientSocket {
    const { port } = this.app().server.address() as AddressInfo;
    const socket: ClientSocket = connect(`http://127.0.0.1:${port}`, {
      path: '/socket.io',
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      extraHeaders: headers,
      ...(auth ? { auth } : {}),
    });
    this.sockets.push(socket);
    return socket;
  }

  async connect(user: TestUser): Promise<ClientSocket> {
    const socket = this.open({ cookie: user.cookie });
    const result = await outcome(socket);
    if (result !== 'connected') throw new Error(`connection refused: ${result}`);
    return socket;
  }

  closeAll(): void {
    for (const socket of this.sockets.splice(0)) socket.disconnect();
  }
}

/** 'connected', or the reason the connection was refused. */
export function outcome(socket: ClientSocket): Promise<string> {
  return new Promise((resolve) => {
    socket.once('connect', () => resolve('connected'));
    socket.once('connect_error', (err) => resolve(err.message));
  });
}

/** Collects every payload of an event. */
export function record<E extends keyof ServerToClientEvents>(socket: ClientSocket, event: E) {
  const events: EventPayload<E>[] = [];
  // Socket.IO's typed `on` cannot express a generic event name.
  (socket.on as (event: E, listener: (payload: EventPayload<E>) => void) => void)(
    event,
    (payload) => events.push(payload),
  );
  return events;
}
