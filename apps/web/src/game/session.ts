import type { Effect, GameView } from '@quizzer/engine';
import type {
  AckErrorCode,
  GameFxEvent,
  GameKickedEvent,
  GameRole,
  GameStateEvent,
  HostCommand,
  PlayerCommand,
} from '@quizzer/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ServerClock } from '../realtime/clock';
import { type AppSocket, request } from '../realtime/socket';

/** Why the game cannot be shown (any more). */
export type GameProblem = 'NOT_FOUND' | 'GAME_FULL' | 'FORBIDDEN' | 'UNAUTHENTICATED' | 'KICKED';

/** Short feedback after a refused command. */
export type GameNotice = 'STALE' | 'OFFLINE' | 'FAILED' | 'NOT_PLAYABLE' | 'NOT_ENOUGH_PLAYERS';

export interface GameState {
  status: 'joining' | 'ready' | 'closed';
  problem: GameProblem | null;
  connected: boolean;
  gameId: string | null;
  quizTitle: string;
  role: GameRole | null;
  /** Revision of `view`; hosts send it with their commands. */
  rev: number;
  view: GameView | null;
  notice: GameNotice | null;
  /** Commands waiting for their answer. */
  pending: number;
  /** Successful joins so far; grows with every rejoin after a reconnect. */
  joins: number;
}

export interface GameSessionOptions {
  /** Wait before joining again after a failed attempt. */
  retryMs: number;
  /** How long a notice stays. */
  noticeMs: number;
}

const DEFAULT_OPTIONS: GameSessionOptions = { retryMs: 2000, noticeMs: 4000 };

const NOTICES: Partial<Record<AckErrorCode, GameNotice>> = {
  STALE_REV: 'STALE',
  NOT_PLAYABLE: 'NOT_PLAYABLE',
  NOT_ENOUGH_PLAYERS: 'NOT_ENOUGH_PLAYERS',
};

/**
 * The game page's conversation with the server: joins (again after every reconnect), keeps
 * the newest view in a store for React and sends commands. `start` and `dispose` may
 * alternate (React StrictMode runs effects twice).
 */
export class GameSession {
  readonly store: StoreApi<GameState>;
  readonly clock: ServerClock;
  private readonly options: GameSessionOptions;
  private readonly fxListeners = new Set<(fx: Effect[]) => void>();
  private wanted: 'player' | 'spectator' | undefined;
  private active = false;
  private joined = false;
  private joining = false;
  /** Bumped on every connect and disconnect: a join answer from an older connection is void. */
  private connection = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly socket: AppSocket,
    readonly code: string,
    options: Partial<GameSessionOptions> & { as?: 'player' | 'spectator' } = {},
  ) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.wanted = options.as;
    this.clock = new ServerClock(socket);
    this.store = createStore<GameState>()(() => ({
      status: 'joining',
      problem: null,
      connected: socket.connected,
      gameId: null,
      quizTitle: '',
      role: null,
      rev: -1,
      view: null,
      notice: null,
      pending: 0,
      joins: 0,
    }));
  }

  start(): void {
    if (this.active) return;
    this.active = true;
    this.socket.on('connect', this.onConnect);
    this.socket.on('disconnect', this.onDisconnect);
    this.socket.on('connect_error', this.onConnectError);
    this.socket.on('game:state', this.onState);
    this.socket.on('game:fx', this.onFx);
    this.socket.on('game:kicked', this.onKicked);
    this.clock.start();
    this.store.setState({ connected: this.socket.connected });
    if (this.socket.connected && this.store.getState().status !== 'closed') void this.join();
  }

  dispose(): void {
    if (!this.active) return;
    this.active = false;
    this.socket.off('connect', this.onConnect);
    this.socket.off('disconnect', this.onDisconnect);
    this.socket.off('connect_error', this.onConnectError);
    this.socket.off('game:state', this.onState);
    this.socket.off('game:fx', this.onFx);
    this.socket.off('game:kicked', this.onKicked);
    this.clock.stop();
    this.clearTimers();
    const { gameId } = this.store.getState();
    if (this.joined && gameId && this.socket.connected) this.socket.emit('game:leave', { gameId });
    this.joined = false;
  }

  /** Effects (buzz won, judged, finale …) for sounds and animations. */
  onEffects(listener: (fx: Effect[]) => void): () => void {
    this.fxListeners.add(listener);
    return () => this.fxListeners.delete(listener);
  }

  /** Joins again as a spectator (the game was full, or this player was removed). */
  watch(): void {
    this.wanted = 'spectator';
    this.store.setState({ status: 'joining', problem: null });
    if (this.socket.connected) void this.join();
  }

  /** Sends a command; false if it was refused (the reason shows as a notice). */
  async send(cmd: HostCommand | PlayerCommand): Promise<boolean> {
    const { gameId, role, rev } = this.store.getState();
    if (!gameId || !this.joined) return false;
    // Hosts act on what they see: an older revision is refused (STALE_REV).
    const payload = role === 'host' ? { gameId, rev, cmd } : { gameId, cmd };
    return this.call(() => request(this.socket, 'game:cmd', payload));
  }

  /**
   * Sends a report that needs no answer and blocks nothing (e.g. a loaded clip): unlike
   * `send`, buttons stay usable and a refusal shows no notice.
   */
  report(cmd: PlayerCommand): void {
    const { gameId } = this.store.getState();
    if (!gameId || !this.joined || !this.socket.connected) return;
    void request(this.socket, 'game:cmd', { gameId, cmd }).catch(() => undefined);
  }

  /** Takes back the last step (hosts). */
  async undo(): Promise<boolean> {
    const { gameId, rev } = this.store.getState();
    if (!gameId || !this.joined) return false;
    return this.call(() => request(this.socket, 'game:undo', { gameId, rev }));
  }

  private async call(send: () => Promise<{ ok: boolean; code?: AckErrorCode }>) {
    if (!this.socket.connected) {
      this.notify('OFFLINE');
      return false;
    }
    this.store.setState((state) => ({ pending: state.pending + 1 }));
    try {
      const ack = await send();
      if (ack.ok) return true;
      if (ack.code === 'UNAUTHENTICATED') this.close('UNAUTHENTICATED');
      // INVALID_PHASE and STALE: someone was faster (a buzz, a double click); the next view
      // shows what happened.
      else if (ack.code !== 'INVALID_PHASE' && ack.code !== 'STALE') {
        this.notify((ack.code && NOTICES[ack.code]) ?? 'FAILED');
      }
      return false;
    } catch {
      this.notify('FAILED');
      return false;
    } finally {
      this.store.setState((state) => ({ pending: state.pending - 1 }));
    }
  }

  private async join(): Promise<void> {
    if (this.joining || !this.active) return;
    this.joining = true;
    const connection = this.connection;
    let again = false;
    try {
      const ack = await request(
        this.socket,
        'game:join',
        this.wanted ? { code: this.code, as: this.wanted } : { code: this.code },
      );
      if (!this.active) return;
      // The connection changed while waiting (the server forgot that join): join again.
      if (connection !== this.connection) {
        again = true;
        return;
      }
      if (!ack.ok) {
        switch (ack.code) {
          case 'NOT_FOUND':
          case 'INVALID_PAYLOAD':
            return this.close('NOT_FOUND');
          case 'GAME_FULL':
          case 'FORBIDDEN':
          case 'UNAUTHENTICATED':
            return this.close(ack.code);
          default:
            return this.retryJoin();
        }
      }
      const { gameId, quizTitle, role, rev, view } = ack.data;
      this.joined = true;
      // Always take the answer's revision: after a server restart it can be lower than ours.
      this.store.setState((state) => ({
        status: 'ready',
        problem: null,
        gameId,
        quizTitle,
        role,
        rev,
        view: view as GameView,
        joins: state.joins + 1,
      }));
    } catch {
      if (connection !== this.connection) again = true;
      else this.retryJoin();
    } finally {
      this.joining = false;
      if (again && this.socket.connected && this.store.getState().status !== 'closed') {
        void this.join();
      }
    }
  }

  private retryJoin(): void {
    if (this.retryTimer || !this.active) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.socket.connected) void this.join();
    }, this.options.retryMs);
  }

  private close(problem: GameProblem): void {
    this.joined = false;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    this.store.setState({ status: 'closed', problem });
  }

  private notify(notice: GameNotice): void {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.store.setState({ notice });
    this.noticeTimer = setTimeout(() => {
      this.noticeTimer = null;
      this.store.setState({ notice: null });
    }, this.options.noticeMs);
  }

  private clearTimers(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.retryTimer = null;
    this.noticeTimer = null;
  }

  private readonly onConnect = () => {
    this.connection += 1;
    this.store.setState({ connected: true });
    if (this.store.getState().status !== 'closed') void this.join();
  };

  private readonly onDisconnect = () => {
    this.connection += 1;
    this.joined = false;
    this.store.setState({ connected: false });
  };

  private readonly onConnectError = (error: Error) => {
    if (error.message === 'UNAUTHENTICATED') this.close('UNAUTHENTICATED');
  };

  private readonly onState = (event: GameStateEvent) => {
    const { gameId, rev } = this.store.getState();
    if (!this.joined || event.gameId !== gameId || event.rev <= rev) return;
    this.store.setState({ rev: event.rev, view: event.view as GameView });
  };

  private readonly onFx = (event: GameFxEvent) => {
    if (!this.joined || event.gameId !== this.store.getState().gameId) return;
    const fx = event.fx as Effect[];
    for (const listener of this.fxListeners) listener(fx);
  };

  private readonly onKicked = (event: GameKickedEvent) => {
    if (event.gameId === this.store.getState().gameId) this.close('KICKED');
  };
}
