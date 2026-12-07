import type { Effect, GameView, HostView, PlayerView } from '@quizzer/engine';
import {
  type Ack,
  type ClockPong,
  type GameCmdResult,
  type GameJoinResult,
  type GameKickedEvent,
  type GameRole,
  type GameStateEvent,
  type GameSummary,
  type HostCommand,
  type PlayerCommand,
  QuizDoc,
  type QuizSettings,
  type QuizSummary,
} from '@quizzer/shared';
import { eq } from 'drizzle-orm';
import { expect, vi } from 'vitest';
import type { App } from '../src/app';
import type { Database } from '../src/db/client';
import { quizzes } from '../src/db/schema';
import type { TestUser } from './helpers';
import type { ClientSocket } from './sockets';

const question = (id: string, prompt: string, answer: string) => ({
  id,
  prompt: { text: prompt },
  answer: { text: answer },
});

/** One round with two categories of two questions each: a whole game in four questions. */
export function smallQuiz(settings: Partial<QuizSettings> = {}): QuizDoc {
  return QuizDoc.parse({
    schemaVersion: 1,
    settings: { maxPlayers: 3, answerTimerSec: 30, buzzer: { windowSec: 10 }, ...settings },
    rounds: [
      {
        id: 'r1',
        name: 'Runde 1',
        rowPoints: [100, 200],
        categories: [
          {
            id: 'tiere',
            name: 'Tiere',
            questions: [question('t1', 'Bellt', 'Hund'), question('t2', 'Miaut', 'Katze')],
          },
          {
            id: 'farben',
            name: 'Farben',
            questions: [question('f1', 'Himmel', 'Blau'), question('f2', 'Gras', 'Grün')],
          },
        ],
      },
    ],
  });
}

/** Stores a quiz document directly (the editor is tested elsewhere). */
export async function storeDoc(database: Database, quizId: string, doc: QuizDoc): Promise<void> {
  await database.db.update(quizzes).set({ doc, playable: true }).where(eq(quizzes.id, quizId));
}

export async function createPlayableQuiz(
  app: App,
  database: Database,
  author: TestUser,
  doc: QuizDoc = smallQuiz(),
  title = 'Tierisch',
): Promise<QuizSummary> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/quizzes',
    headers: { cookie: author.cookie },
    payload: { title },
  });
  const { quiz } = res.json<{ quiz: QuizSummary }>();
  await storeDoc(database, quiz.id, doc);
  return quiz;
}

export async function openLobby(app: App, host: TestUser, quizId: string): Promise<GameSummary> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/games',
    headers: { cookie: host.cookie },
    payload: { quizId },
  });
  expect(res.statusCode).toBe(201);
  return res.json<{ game: GameSummary }>().game;
}

/** A browser in a game: keeps the newest view like the real client does. */
export class GameClient {
  readonly states: GameStateEvent<GameView>[] = [];
  readonly fx: Effect[] = [];
  readonly kicked: GameKickedEvent[] = [];
  gameId = '';
  role: GameRole | null = null;
  rev = -1;
  private latest: GameView | null = null;

  constructor(
    readonly user: TestUser,
    readonly socket: ClientSocket,
  ) {
    socket.on('game:state', (event) => {
      const typed = event as GameStateEvent<GameView>;
      this.states.push(typed);
      if (typed.rev > this.rev) {
        this.rev = typed.rev;
        this.latest = typed.view;
      }
    });
    socket.on('game:fx', (event) => this.fx.push(...(event.fx as Effect[])));
    socket.on('game:kicked', (event) => this.kicked.push(event));
  }

  async join(code: string, as?: 'player' | 'spectator'): Promise<Ack<GameJoinResult<GameView>>> {
    const payload = as ? { code, as } : { code };
    const ack = (await this.socket.timeout(5000).emitWithAck('game:join', payload)) as Ack<
      GameJoinResult<GameView>
    >;
    if (ack.ok) {
      this.gameId = ack.data.gameId;
      this.role = ack.data.role;
      if (ack.data.rev >= this.rev) {
        this.rev = ack.data.rev;
        this.latest = ack.data.view;
      }
    }
    return ack;
  }

  async joined(code: string, as?: 'player' | 'spectator'): Promise<GameJoinResult<GameView>> {
    const ack = await this.join(code, as);
    if (!ack.ok) throw new Error(`join failed: ${ack.code}`);
    return ack.data;
  }

  /** Hosts send the revision they acted on, like the real client. */
  cmd(
    cmd: HostCommand | PlayerCommand,
    rev: number | undefined = this.role === 'host' ? this.rev : undefined,
  ): Promise<Ack<GameCmdResult>> {
    const payload =
      rev === undefined ? { gameId: this.gameId, cmd } : { gameId: this.gameId, rev, cmd };
    return this.socket.timeout(5000).emitWithAck('game:cmd', payload) as Promise<
      Ack<GameCmdResult>
    >;
  }

  async ok(cmd: HostCommand | PlayerCommand): Promise<void> {
    expect(await this.cmd(cmd), `${this.user.name}: ${cmd.type}`).toMatchObject({ ok: true });
  }

  undo(rev = this.rev): Promise<Ack<GameCmdResult>> {
    return this.socket.timeout(5000).emitWithAck('game:undo', {
      gameId: this.gameId,
      rev,
    }) as Promise<Ack<GameCmdResult>>;
  }

  /** Asks for the server time; also a round trip after earlier events of this connection. */
  ping(t0 = 0): Promise<ClockPong> {
    return this.socket.timeout(5000).emitWithAck('clock:ping', { t0 }) as Promise<ClockPong>;
  }

  leave(): void {
    this.socket.emit('game:leave', { gameId: this.gameId });
  }

  get view(): GameView {
    if (!this.latest) throw new Error(`${this.user.name} has no view`);
    return this.latest;
  }

  get hostView(): HostView {
    const view = this.view;
    if (view.role !== 'host') throw new Error(`${this.user.name} is not a host`);
    return view;
  }

  get playerView(): PlayerView {
    const view = this.view;
    if (view.role === 'host') throw new Error(`${this.user.name} is a host`);
    return view;
  }

  /** Waits until the newest view satisfies `check` (which throws or returns false otherwise). */
  async until(check: (view: GameView) => unknown): Promise<GameView> {
    await vi.waitFor(() => {
      if (check(this.view) === false) throw new Error('not yet');
    });
    return this.view;
  }
}
