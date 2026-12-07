import {
  ClockPingPayload,
  type ClockPong,
  GameCmdPayload,
  type GameCmdResult,
  GameJoinPayload,
  type GameJoinResult,
  GameLeavePayload,
  GameUndoPayload,
  type QuizImage,
} from '@quizzer/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { MediaSigner } from '../media/signing';
import type { GameService } from '../games/service';
import type { GameClock } from './clock';
import { GameRoom } from './gameRoom';
import type { AppSocket } from './io';
import { answer, type Reply } from './reply';

/**
 * Live games over Socket.IO. Rooms are loaded from the database on the first join (also after
 * a restart) and stay in memory while the game is open; ended games are unloaded once nobody
 * looks at them any more.
 */
export class GameHub {
  private readonly rooms = new Map<string, GameRoom>();
  private readonly loading = new Map<string, Promise<GameRoom | null>>();
  /** Final saves of rooms that closed themselves; a reload waits for them. */
  private readonly closing = new Map<string, Promise<void>>();

  constructor(
    private readonly games: GameService,
    private readonly clock: GameClock,
    private readonly signer: MediaSigner,
    private readonly log: FastifyBaseLogger,
    /** Renders the obscured stages of a quiz's images ahead of its questions. */
    private readonly prepareImages?: (images: QuizImage[]) => void,
  ) {}

  register(socket: AppSocket): void {
    socket.on('game:join', (payload: unknown, reply?: Reply<GameJoinResult>) => {
      void this.join(socket, payload, reply);
    });
    socket.on('game:cmd', (payload: unknown, reply?: Reply<GameCmdResult>) => {
      void this.command(socket, payload, reply);
    });
    socket.on('game:undo', (payload: unknown, reply?: Reply<GameCmdResult>) => {
      void this.undo(socket, payload, reply);
    });
    socket.on('game:leave', (payload: unknown) => {
      const parsed = GameLeavePayload.safeParse(payload);
      if (parsed.success) void this.rooms.get(parsed.data.gameId)?.leave(socket);
    });
    socket.on('clock:ping', (payload: unknown, reply?: (pong: ClockPong) => void) => {
      const parsed = ClockPingPayload.safeParse(payload);
      if (parsed.success && typeof reply === 'function') {
        reply({ t0: parsed.data.t0, ts: this.clock.now() });
      }
    });
    socket.on('disconnect', (reason) => {
      // On shutdown the games are saved as they are; nobody counts as gone.
      if (reason === 'server shutting down') return;
      for (const room of this.rooms.values()) {
        if (room.has(socket.id)) void room.leave(socket);
      }
    });
  }

  /**
   * Ends open games without any change since `before`; returns how many. Lobbies nobody
   * started are aborted, evenings that reached the finale count for the leaderboard.
   */
  async endAbandoned(before: Date): Promise<number> {
    const ids = await this.games.staleOpenGames(before);
    for (const id of ids) {
      const room = await this.open(id);
      await room?.endAbandoned();
    }
    return ids.length;
  }

  /** Safety net: unloads ended games nobody looks at. */
  async closeIdleRooms(): Promise<void> {
    await Promise.all([...this.rooms.values()].map((room) => room.closeIfIdle()));
  }

  /** Saves every game as it is (on shutdown); the hub takes no further requests. */
  async close(): Promise<void> {
    await Promise.allSettled(this.loading.values());
    const rooms = [...this.rooms.values()];
    this.rooms.clear();
    await Promise.all([...rooms.map((room) => room.close()), ...this.closing.values()]);
  }

  /** Games currently in memory (for tests). */
  get loadedGames(): number {
    return this.rooms.size;
  }

  private async join(socket: AppSocket, payload: unknown, reply: Reply<GameJoinResult>) {
    const parsed = GameJoinPayload.safeParse(payload);
    if (!parsed.success) return answer(reply, { ok: false, code: 'INVALID_PAYLOAD' });
    try {
      const gameId = await this.games.findByCode(parsed.data.code);
      if (!gameId) return answer(reply, { ok: false, code: 'NOT_FOUND' });
      // A room can unload itself just before the join reaches it; then it is loaded again.
      for (let attempt = 0; attempt < 3; attempt++) {
        const room = await this.open(gameId);
        if (!room) return answer(reply, { ok: false, code: 'NOT_FOUND' });
        const isHost = await this.games.isHost(room, socket.data.user.id);
        // A connection takes part in one game at a time.
        for (const other of this.rooms.values()) {
          if (other !== room && other.has(socket.id)) await other.leave(socket);
        }
        const outcome = await room.join(socket, parsed.data.as, isHost);
        if (outcome !== 'CLOSED') return answer(reply, outcome);
      }
      answer(reply, { ok: false, code: 'INTERNAL' });
    } catch (err) {
      this.log.error({ err }, 'joining a game failed');
      answer(reply, { ok: false, code: 'INTERNAL' });
    }
  }

  private async command(socket: AppSocket, payload: unknown, reply: Reply<GameCmdResult>) {
    const parsed = GameCmdPayload.safeParse(payload);
    if (!parsed.success) return answer(reply, { ok: false, code: 'INVALID_PAYLOAD' });
    const room = this.rooms.get(parsed.data.gameId);
    if (!room)
      return answer(reply, { ok: false, code: 'FORBIDDEN', message: 'Join the game first' });
    try {
      answer(reply, await room.command(socket, parsed.data));
    } catch (err) {
      this.log.error({ err, gameId: parsed.data.gameId }, 'game command failed');
      answer(reply, { ok: false, code: 'INTERNAL' });
    }
  }

  private async undo(socket: AppSocket, payload: unknown, reply: Reply<GameCmdResult>) {
    const parsed = GameUndoPayload.safeParse(payload);
    if (!parsed.success) return answer(reply, { ok: false, code: 'INVALID_PAYLOAD' });
    const room = this.rooms.get(parsed.data.gameId);
    if (!room)
      return answer(reply, { ok: false, code: 'FORBIDDEN', message: 'Join the game first' });
    try {
      answer(reply, await room.undo(socket, parsed.data.rev));
    } catch (err) {
      this.log.error({ err, gameId: parsed.data.gameId }, 'game undo failed');
      answer(reply, { ok: false, code: 'INTERNAL' });
    }
  }

  /** The game's room, loaded from the database if necessary; null if there is no such game. */
  private open(gameId: string): Promise<GameRoom | null> {
    const loaded = this.rooms.get(gameId);
    if (loaded) return Promise.resolve(loaded);
    let pending = this.loading.get(gameId);
    if (!pending) {
      pending = this.load(gameId).finally(() => this.loading.delete(gameId));
      this.loading.set(gameId, pending);
    }
    return pending;
  }

  private async load(gameId: string): Promise<GameRoom | null> {
    await this.closing.get(gameId);
    const stored = await this.games.load(gameId);
    if (!stored) return null;
    const room = new GameRoom(stored, {
      games: this.games,
      clock: this.clock,
      signer: this.signer,
      log: this.log,
      prepareImages: this.prepareImages,
      onClosed: (closed, saved) => {
        if (this.rooms.get(closed.id) === closed) this.rooms.delete(closed.id);
        const done = saved.finally(() => {
          if (this.closing.get(closed.id) === done) this.closing.delete(closed.id);
        });
        this.closing.set(closed.id, done);
      },
    });
    this.rooms.set(gameId, room);
    return room;
  }
}
