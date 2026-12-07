import {
  type Actor,
  type Effect,
  type EngineInput,
  type EngineResult,
  GameSession,
  type GameState,
  type GameView,
  type ProjectionContext,
  projectForHost,
  projectForPlayer,
  restoreGame,
} from '@quizzer/engine';
import type {
  Ack,
  GameCmdPayload,
  GameCmdResult,
  GameJoinResult,
  GameRole,
  QuizDoc,
  QuizImage,
} from '@quizzer/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { GameService, GameSnapshot, StoredGame } from '../games/service';
import { type MediaSigner, SignedUrlCache } from '../media/signing';
import type { GameClock } from './clock';
import type { AppSocket } from './io';

/** Changes are written at most this often; important steps at once. */
export const SAVE_THROTTLE_MS = 1000;
const SAVE_RETRY_MS = 5000;

const SYSTEM: Actor = { role: 'system', userId: null };

interface Member {
  socket: AppSocket;
  userId: string;
  role: GameRole;
  /** The last view sent to a player or spectator, as JSON. */
  lastView?: string;
}

export interface GameRoomDeps {
  games: GameService;
  clock: GameClock;
  /** Signs the media URLs in views. */
  signer: MediaSigner;
  /** Renders the obscured stages of the quiz's images ahead of time. */
  prepareImages?: (images: QuizImage[]) => void;
  log: FastifyBaseLogger;
  /**
   * The room closed itself (an ended game nobody looks at any more); `saved` settles once its
   * last changes are written.
   */
  onClosed: (room: GameRoom, saved: Promise<void>) => void;
}

/** `CLOSED`: the room was unloaded in the meantime; load the game again and retry. */
export type JoinOutcome = Ack<GameJoinResult<GameView>> | 'CLOSED';

/** The question images of a quiz that are uncovered stage by stage (answers show theirs whole). */
function revealImages(quiz: QuizDoc): QuizImage[] {
  const images: QuizImage[] = [];
  for (const round of quiz.rounds) {
    for (const category of round.categories) {
      for (const { prompt } of category.questions) {
        if (prompt.image && prompt.image.reveal !== 'none') images.push(prompt.image);
      }
    }
  }
  return images;
}

function finishedTiles(state: GameState): number {
  return Object.keys(state.progress.tiles).length;
}

/** Steps worth saving at once rather than with the next throttled save. */
function isMilestone(previous: GameState, next: GameState): boolean {
  return (
    previous.status !== next.status ||
    finishedTiles(previous) !== finishedTiles(next) ||
    previous.progress.roundIndex !== next.progress.roundIndex
  );
}

/**
 * One game in memory, authoritative while it is open. Everything that touches the game runs
 * one at a time in arrival order (joins, commands, timers), so the first buzz to reach the
 * server wins. After every change each member gets the complete view for their role.
 */
export class GameRoom {
  readonly id: string;
  readonly code: string;
  readonly hostId: string;
  readonly quizId: string | null;
  private quizTitle: string;
  private readonly session: GameSession;
  private readonly urls: SignedUrlCache;
  /** Counts changes; clients drop views older than the one they have. */
  private rev: number;
  /** socketId → member */
  private readonly members = new Map<string, Member>();
  private queue: Promise<unknown> = Promise.resolve();
  private cancelDeadline: (() => void) | null = null;
  private closed = false;

  private dirty = false;
  private quizRefreshed = false;
  private cancelSave: (() => void) | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    stored: StoredGame,
    private readonly deps: GameRoomDeps,
  ) {
    this.id = stored.id;
    this.code = stored.code;
    this.hostId = stored.hostId;
    this.quizId = stored.quizId;
    this.quizTitle = stored.quizTitle;
    this.rev = stored.rev;
    // After a restart nobody is connected yet: players get a fresh grace period.
    const state = restoreGame(stored.state, stored.quiz, deps.clock.now());
    this.session = new GameSession({ state, quiz: stored.quiz, media: stored.media });
    this.urls = new SignedUrlCache(deps.signer, () => deps.clock.now());
    this.scheduleDeadline();
    if (this.isOpen) deps.prepareImages?.(revealImages(stored.quiz));
  }

  get isOpen(): boolean {
    const status = this.session.state.status;
    return status === 'lobby' || status === 'running';
  }

  has(socketId: string): boolean {
    return this.members.has(socketId);
  }

  /**
   * Hosts are the quiz's authors (`isHost`); everyone else plays, unless they ask to watch.
   * Players are refused when the game is full (GAME_FULL) or they were kicked (FORBIDDEN).
   */
  join(
    socket: AppSocket,
    wanted: 'player' | 'spectator' | undefined,
    isHost: boolean,
  ): Promise<JoinOutcome> {
    return this.run((): JoinOutcome => {
      if (this.closed) return 'CLOSED';
      // Gone while the game was loading; nobody would receive anything.
      if (socket.disconnected) return { ok: false, code: 'INTERNAL' };
      // The same connection joining again replaces its membership.
      this.removeMember(socket.id);

      const user = socket.data.user;
      let role: GameRole = wanted === 'spectator' ? 'spectator' : isHost ? 'host' : 'player';
      const previous = this.session.state;
      let result: EngineResult | null = null;
      if (role === 'player') {
        if (this.isOpen) {
          result = this.session.dispatch(
            {
              type: 'connected',
              player: { id: user.id, name: user.displayName, avatarUrl: user.avatarUrl },
            },
            SYSTEM,
            this.deps.clock.now(),
          );
          if (!result.ok) return { ok: false, code: result.code };
        } else {
          // An ended game: whoever played sees their own result, everyone else watches.
          const player = previous.players[user.id];
          if (!player || player.kicked) role = 'spectator';
        }
      }

      const member: Member = { socket, userId: user.id, role };
      this.members.set(socket.id, member);
      if (result?.ok && result.changed) this.commit(previous, result.fx);
      return {
        ok: true,
        data: {
          gameId: this.id,
          code: this.code,
          quizTitle: this.quizTitle,
          role,
          rev: this.rev,
          view: this.viewFor(member),
        },
      };
    });
  }

  leave(socket: AppSocket): Promise<void> {
    return this.run(() => {
      this.removeMember(socket.id);
      this.closeIfAbandoned();
    });
  }

  command(socket: AppSocket, payload: GameCmdPayload): Promise<Ack<GameCmdResult>> {
    return this.run(async (): Promise<Ack<GameCmdResult>> => {
      const member = this.members.get(socket.id);
      if (!member) return { ok: false, code: 'FORBIDDEN', message: 'Join the game first' };
      if (member.role === 'spectator') return { ok: false, code: 'FORBIDDEN' };
      if (member.role === 'host') {
        // The host decided on an older state (a buzz or another host came first).
        if (payload.rev !== undefined && payload.rev !== this.rev) {
          return { ok: false, code: 'STALE_REV' };
        }
        if (payload.cmd.type === 'startGame' && this.session.state.status === 'lobby') {
          const refused = await this.refreshQuiz();
          if (refused) return refused;
        }
      }
      const actor: Actor = {
        role: member.role === 'host' ? 'host' : 'player',
        userId: member.userId,
      };
      const result = this.dispatch(payload.cmd, actor);
      if (!result.ok) return { ok: false, code: result.code };
      return { ok: true, data: { rev: this.rev } };
    });
  }

  undo(socket: AppSocket, rev: number): Promise<Ack<GameCmdResult>> {
    return this.run((): Ack<GameCmdResult> => {
      const member = this.members.get(socket.id);
      if (member?.role !== 'host') return { ok: false, code: 'FORBIDDEN' };
      // Two hosts pressing undo at once must not take back two steps.
      if (rev !== this.rev) return { ok: false, code: 'STALE_REV' };
      const previous = this.session.state;
      const result = this.session.undo(this.deps.clock.now());
      if (!result.ok) return { ok: false, code: result.code };
      this.commit(previous, result.fx);
      return { ok: true, data: { rev: this.rev } };
    });
  }

  /**
   * Ends a game nobody touched for long. Counts for the leaderboard only if the finale was
   * reached; the host can no longer decide.
   */
  async endAbandoned(): Promise<void> {
    await this.run(() => {
      if (this.closed || !this.isOpen) return;
      const record = this.session.state.progress.finale !== null;
      this.dispatch({ type: 'endGame', record }, { role: 'host', userId: null });
      this.closeIfAbandoned();
    });
    // The end is saved at once; wait for it.
    await this.saving;
  }

  /** Unloads an ended game nobody looks at (also run periodically as a safety net). */
  closeIfIdle(): Promise<void> {
    return this.run(() => this.closeIfAbandoned());
  }

  /** Stops the timers and writes pending changes; the room takes no further requests. */
  close(): Promise<void> {
    return this.run(async () => {
      this.shutDown();
      await this.flush();
    });
  }

  // ---------------------------------------------------------------------------------------------

  /** Runs tasks one after another; a failing task does not stop the queue. */
  private run<T>(task: () => T | Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private shutDown(): void {
    this.closed = true;
    this.cancelDeadline?.();
    this.cancelDeadline = null;
  }

  private closeIfAbandoned(): void {
    if (this.closed || this.isOpen || this.members.size > 0) return;
    this.shutDown();
    this.deps.onClosed(this, this.flush());
  }

  private removeMember(socketId: string): void {
    const member = this.members.get(socketId);
    if (!member) return;
    this.members.delete(socketId);
    if (member.role !== 'player' || !this.isOpen) return;
    // Another tab of the same player keeps them connected.
    for (const other of this.members.values()) {
      if (other.role === 'player' && other.userId === member.userId) return;
    }
    this.dispatch({ type: 'disconnected', playerId: member.userId }, SYSTEM);
  }

  /** The game starts with the quiz as it is now (fixed while the lobby was open). */
  private async refreshQuiz(): Promise<Ack<GameCmdResult> | null> {
    const quiz = await this.deps.games.playableQuiz(this.quizId);
    if (quiz === null) return null;
    if (!quiz.ok) return { ok: false, code: 'NOT_PLAYABLE' };
    this.session.quiz = quiz.doc;
    this.session.media = quiz.media;
    this.quizTitle = quiz.title;
    this.quizRefreshed = true;
    this.deps.prepareImages?.(revealImages(quiz.doc));
    return null;
  }

  /** Applies an input; on a change, informs everyone, reschedules timers and saves. */
  private dispatch(input: EngineInput, actor: Actor): EngineResult {
    const previous = this.session.state;
    const result = this.session.dispatch(input, actor, this.deps.clock.now());
    if (result.ok && result.changed) this.commit(previous, result.fx);
    return result;
  }

  private commit(previous: GameState, fx: readonly Effect[]): void {
    this.rev += 1;
    for (const effect of fx) {
      if (effect.type === 'kicked') this.removeKicked(effect.playerId);
    }
    this.broadcast();
    if (fx.length > 0) {
      const event = { gameId: this.id, fx: [...fx] };
      for (const member of this.members.values()) member.socket.emit('game:fx', event);
    }
    this.scheduleDeadline();
    this.markDirty(isMilestone(previous, this.session.state));
  }

  private removeKicked(userId: string): void {
    for (const [socketId, member] of this.members) {
      if (member.role !== 'player' || member.userId !== userId) continue;
      this.members.delete(socketId);
      member.socket.emit('game:kicked', { gameId: this.id });
    }
  }

  private projectionContext(): ProjectionContext {
    return {
      quiz: this.session.quiz,
      media: this.session.media,
      mediaUrl: (mediaId, variant) => this.urls.get(mediaId, variant),
    };
  }

  private viewFor(member: Pick<Member, 'role' | 'userId'>): GameView {
    const ctx = this.projectionContext();
    const state = this.session.state;
    if (member.role === 'host') return projectForHost(state, ctx, this.session.undoLabel);
    return projectForPlayer(state, ctx, member.role === 'player' ? member.userId : null);
  }

  /**
   * Every member gets the view for their role; each view is computed once. Players and
   * spectators send no revision with their commands, so a view of theirs that did not change
   * (e.g. when someone reports a loaded clip) is not sent again. Hosts get every revision.
   */
  private broadcast(): void {
    const views = new Map<string, { view: GameView; json: string | null }>();
    for (const member of this.members.values()) {
      const key = member.role === 'player' ? `player:${member.userId}` : member.role;
      let entry = views.get(key);
      if (!entry) {
        const view = this.viewFor(member);
        entry = { view, json: member.role === 'host' ? null : JSON.stringify(view) };
        views.set(key, entry);
      }
      if (entry.json !== null) {
        if (member.lastView === entry.json) continue;
        member.lastView = entry.json;
      }
      member.socket.emit('game:state', { gameId: this.id, rev: this.rev, view: entry.view });
    }
  }

  /** One timer for the earliest deadline (answer timer, buzzer, clip end, grace period). */
  private scheduleDeadline(): void {
    this.cancelDeadline?.();
    this.cancelDeadline = null;
    const at = this.session.nextDeadline();
    if (at === null || this.closed) return;
    const delay = Math.max(0, at - this.deps.clock.now());
    this.cancelDeadline = this.deps.clock.setTimer(() => {
      this.cancelDeadline = null;
      void this.run(() => this.tick());
    }, delay);
  }

  private tick(): void {
    if (this.closed) return;
    const result = this.dispatch({ type: 'tick' }, SYSTEM);
    if (!result.ok) {
      this.deps.log.error({ gameId: this.id, code: result.code }, 'game tick failed');
    } else if (!result.changed) {
      // The timer fired a moment early: wait again.
      this.scheduleDeadline();
    }
  }

  private markDirty(urgent: boolean): void {
    this.dirty = true;
    if (urgent) {
      void this.flush();
      return;
    }
    this.cancelSave ??= this.deps.clock.setTimer(() => {
      this.cancelSave = null;
      void this.flush();
    }, SAVE_THROTTLE_MS);
  }

  /** Writes pending changes; saves run one after another, in order. */
  private flush(): Promise<void> {
    this.cancelSave?.();
    this.cancelSave = null;
    if (!this.dirty) return this.saving;
    this.dirty = false;
    const snapshot: GameSnapshot = { state: this.session.state, rev: this.rev };
    if (this.quizRefreshed) {
      snapshot.quiz = { doc: this.session.quiz, title: this.quizTitle };
      this.quizRefreshed = false;
    }
    this.saving = this.saving
      .then(() => this.deps.games.save(this.id, snapshot))
      .catch((err: unknown) => {
        this.deps.log.error({ err, gameId: this.id }, 'saving a game failed');
        this.dirty = true;
        if (snapshot.quiz) this.quizRefreshed = true;
        if (!this.closed) {
          this.cancelSave ??= this.deps.clock.setTimer(() => {
            this.cancelSave = null;
            void this.flush();
          }, SAVE_RETRY_MS);
        }
      });
    return this.saving;
  }
}
