import type { HostCommand, QuizDoc } from '@quizzer/shared';
import { createGame } from '../create';
import { projectForHost, projectForPlayer, type HostView, type PlayerView } from '../project';
import { computeScores } from '../scoring';
import { GameSession } from '../session';
import { GRACE_MS } from '../timers';
import type {
  Actor,
  EngineErrorCode,
  EngineInput,
  EngineResult,
  Effect,
  GameState,
  OpenQuestion,
} from '../types';
import { buildQuiz, projectionContext } from './fixtures';

const HOST: Actor = { role: 'host', userId: 'host' };
const SYSTEM: Actor = { role: 'system', userId: null };

export const START_TIME = 1_700_000_000_000;

/**
 * Readable game scripts for tests:
 *
 *   scenario().join('anna', 'ben').start({ turn: 'anna' })
 *     .open('r0c0q0').wrong().buzz('ben').right()
 *     .expectScores({ anna: -50, ben: 50 });
 *
 * Player IDs double as names. Every step must succeed; `fails()` checks error codes.
 */
export class Scenario {
  readonly session: GameSession;
  now = START_TIME;
  /** Effects of the most recent step. */
  fx: Effect[] = [];
  lastResult: EngineResult | null = null;

  constructor(quiz: QuizDoc, seed: number) {
    this.session = new GameSession({ state: createGame({ seed, now: this.now }), quiz });
  }

  get state(): GameState {
    return this.session.state;
  }

  get quiz(): QuizDoc {
    return this.session.quiz;
  }

  get turn(): string | null {
    return this.state.progress.turn;
  }

  get question(): OpenQuestion {
    const question = this.state.progress.question;
    if (!question) throw new Error('no open question');
    return question;
  }

  /** Sends an input and returns the raw result without asserting anything. */
  send(input: EngineInput, actor: Actor): EngineResult {
    const result = this.session.dispatch(input, actor, this.now);
    this.lastResult = result;
    this.fx = result.ok ? result.fx : [];
    return result;
  }

  private must(input: EngineInput, actor: Actor): this {
    const result = this.send(input, actor);
    if (!result.ok) throw new Error(`${input.type} failed with ${result.code}`);
    return this;
  }

  /** Expects the step to fail with `code` and the state to stay untouched. */
  fails(code: EngineErrorCode, step: (s: this) => unknown): this {
    const before = this.state;
    this.lastResult = null;
    try {
      step(this);
    } catch (error) {
      // `step` has set lastResult, which control flow analysis cannot see.
      const last = this.lastResult as EngineResult | null;
      if (last && !last.ok && last.code === code) {
        if (this.state !== before)
          throw new Error('state changed by a failed step', { cause: error });
        return this;
      }
      throw error;
    }
    throw new Error(`expected ${code}, but the step succeeded`);
  }

  host(command: HostCommand): this {
    return this.must(command, HOST);
  }

  player(playerId: string, input: EngineInput): this {
    return this.must(input, { role: 'player', userId: playerId });
  }

  system(input: EngineInput): this {
    return this.must(input, SYSTEM);
  }

  // Roster -------------------------------------------------------------------------------------

  join(...playerIds: string[]): this {
    for (const id of playerIds)
      this.system({ type: 'connected', player: { id, name: id, avatarUrl: null } });
    return this;
  }

  disconnect(playerId: string): this {
    return this.system({ type: 'disconnected', playerId });
  }

  /** Disconnects and lets the grace period run out. */
  leave(playerId: string): this {
    return this.disconnect(playerId).advance(GRACE_MS);
  }

  reconnect(playerId: string): this {
    return this.join(playerId);
  }

  kick(playerId: string): this {
    return this.host({ type: 'kick', playerId });
  }

  /** Team mode with the given teams: `{ Rot: ['anna', 'ben'], Blau: ['carl'] }`. */
  teams(spec: Record<string, string[]>): this {
    this.host({ type: 'setMode', mode: 'teams' });
    const existing = this.state.teams;
    return this.host({
      type: 'setTeams',
      teams: Object.entries(spec).map(([name, memberIds], index) => ({
        id: existing[index]?.id ?? null,
        name,
        memberIds,
      })),
    });
  }

  /** ID of the team with this name. */
  team(name: string): string {
    const team = this.state.teams.find((t) => t.name === name);
    if (!team) throw new Error(`no team ${name}`);
    return team.id;
  }

  start(options: { turn?: string } = {}): this {
    this.host({ type: 'startGame' });
    if (options.turn !== undefined && this.turn !== options.turn) {
      this.host({ type: 'setTurn', contestantId: options.turn });
    }
    return this;
  }

  // Board and question --------------------------------------------------------------------------

  open(questionId: string): this {
    return this.host({ type: 'openTile', questionId });
  }

  right(): this {
    return this.host({ type: 'judge', correct: true });
  }

  wrong(): this {
    return this.host({ type: 'judge', correct: false });
  }

  buzz(playerId: string, windowId?: number): this {
    const id = windowId ?? this.state.progress.question?.buzzWindow?.id ?? -1;
    return this.player(playerId, { type: 'buzz', windowId: id });
  }

  skip(): this {
    return this.host({ type: 'skipBuzzer' });
  }

  close(): this {
    return this.host({ type: 'closeQuestion' });
  }

  reveal(): this {
    return this.host({ type: 'reveal' });
  }

  startTimer(): this {
    return this.host({ type: 'startAnswerTimer' });
  }

  switchRound(roundIndex: number): this {
    return this.host({ type: 'switchRound', roundIndex });
  }

  setTurn(contestantId: string): this {
    return this.host({ type: 'setTurn', contestantId });
  }

  adjust(contestantId: string, delta: number): this {
    return this.host({ type: 'adjustScore', contestantId, delta });
  }

  end(record = true): this {
    return this.host({ type: 'endGame', record });
  }

  undo(): this {
    const result = this.session.undo(this.now);
    this.lastResult = result;
    if (!result.ok) throw new Error(`undo failed with ${result.code}`);
    return this;
  }

  /** Moves the clock forward and lets the engine process due deadlines. */
  advance(ms: number): this {
    this.now += ms;
    this.send({ type: 'tick' }, SYSTEM);
    return this;
  }

  /** Plays a question to the end: the turn holder answers correctly. */
  playRight(questionId: string): this {
    return this.open(questionId).right();
  }

  // Inspection ---------------------------------------------------------------------------------

  scores(): Record<string, number> {
    return Object.fromEntries(computeScores(this.state));
  }

  playerView(viewerId: string | null): PlayerView {
    return projectForPlayer(this.state, projectionContext(this.quiz, this.session.media), viewerId);
  }

  hostView(): HostView {
    return projectForHost(
      this.state,
      projectionContext(this.quiz, this.session.media),
      this.session.undoLabel,
    );
  }
}

export function scenario(options: { quiz?: QuizDoc; seed?: number } = {}): Scenario {
  return new Scenario(options.quiz ?? buildQuiz(), options.seed ?? 1);
}
