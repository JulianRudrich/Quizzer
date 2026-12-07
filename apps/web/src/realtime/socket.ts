import type {
  Ack,
  ClientToServerEvents,
  ClockPong,
  GameCmdResult,
  GameJoinResult,
  QuizJoinResult,
  QuizOpsResult,
  ServerToClientEvents,
} from '@quizzer/shared';
import { io, type Socket } from 'socket.io-client';

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: AppSocket | null = null;

/**
 * The one Socket.IO connection of the page (same origin; the session cookie authenticates
 * it). Created on first use and kept for the page's lifetime; `connectSocket` connects it.
 */
export function getSocket(): AppSocket {
  if (!socket) {
    const created: AppSocket = io({ path: '/socket.io', autoConnect: false });
    created.on('disconnect', (reason) => {
      // The server closes connections on errors it cannot answer for; come back, and the
      // editor reloads what it needs. (After a logout the attempt fails as unauthenticated.)
      if (reason !== 'io server disconnect') return;
      setTimeout(() => {
        if (socket === created && !created.active) created.connect();
      }, 1000);
    });
    socket = created;
  }
  return socket;
}

/**
 * The connection, connected. Socket.IO reconnects on its own after network errors, but not
 * after a refused handshake (e.g. the session had expired): this tries again.
 */
export function connectSocket(): AppSocket {
  const current = getSocket();
  if (!current.active) current.connect();
  return current;
}

/** Ends the connection, e.g. on logout. */
export function closeSocket(): void {
  socket?.removeAllListeners();
  socket?.disconnect();
  socket = null;
}

export const ACK_TIMEOUT_MS = 8000;

interface AckData {
  'quiz:join': QuizJoinResult;
  'quiz:ops': QuizOpsResult;
  'game:join': GameJoinResult;
  'game:cmd': GameCmdResult;
  'game:undo': GameCmdResult;
}

/** Emits with acknowledgement; rejects if the server does not answer in time. */
export function request<E extends keyof AckData>(
  target: Pick<AppSocket, 'timeout'>,
  event: E,
  payload: Parameters<ClientToServerEvents[E]>[0],
  timeoutMs = ACK_TIMEOUT_MS,
): Promise<Ack<AckData[E]>> {
  // `timeout()` loses the acknowledgement types of the event map.
  const emitter = target.timeout(timeoutMs) as unknown as {
    emitWithAck(event: E, payload: unknown): Promise<Ack<AckData[E]>>;
  };
  return emitter.emitWithAck(event, payload);
}

/** Asks the server for its time (see `ServerClock`). */
export function pingClock(
  target: Pick<AppSocket, 'timeout'>,
  t0: number,
  timeoutMs = ACK_TIMEOUT_MS,
): Promise<ClockPong> {
  const emitter = target.timeout(timeoutMs) as unknown as {
    emitWithAck(event: 'clock:ping', payload: { t0: number }): Promise<ClockPong>;
  };
  return emitter.emitWithAck('clock:ping', { t0 });
}
