import fc from 'fast-check';
import type { HostCommand, QuizDoc } from '@quizzer/shared';
import { activePlayers, contestantOfPlayer, isPlayerPresent } from '../contestants';
import { createGame } from '../create';
import { allQuestionIds } from '../quiz';
import { GameSession } from '../session';
import type { Actor, EngineResult, GameState } from '../types';

/** Random game actions for property tests: host commands, buzzes, presence, time, undo. */
export type Action =
  | { kind: 'host'; command: HostCommand }
  | { kind: 'buzz'; playerId: string; stale: boolean }
  /** Opens the `pick`-th unused tile of the current round (keeps random games moving). */
  | { kind: 'openAny'; pick: number }
  /** Buzz by the `pick`-th player who may buzz right now. */
  | { kind: 'buzzAny'; pick: number }
  | { kind: 'connect'; playerId: string }
  | { kind: 'disconnect'; playerId: string }
  | { kind: 'advance'; ms: number }
  | { kind: 'undo' };

export const PLAYER_IDS = ['anna', 'ben', 'carl', 'dora'] as const;

export function actionArbitrary(quiz: QuizDoc): fc.Arbitrary<Action> {
  const questionIds = allQuestionIds(quiz);
  const playerId = fc.constantFrom(...PLAYER_IDS);
  const host = (command: fc.Arbitrary<HostCommand>) =>
    command.map((c): Action => ({ kind: 'host', command: c }));
  const simple = (
    type:
      'skipBuzzer' | 'reveal' | 'closeQuestion' | 'startAnswerTimer' | 'showFinale' | 'hideFinale',
  ) => host(fc.constant({ type }));
  return fc.oneof(
    {
      weight: 8,
      arbitrary: host(
        fc.constantFrom(...questionIds).map((questionId) => ({ type: 'openTile', questionId })),
      ),
    },
    { weight: 8, arbitrary: host(fc.boolean().map((correct) => ({ type: 'judge', correct }))) },
    {
      weight: 8,
      arbitrary: fc
        .record({ playerId, stale: fc.boolean() })
        .map((b): Action => ({ kind: 'buzz', ...b })),
    },
    { weight: 10, arbitrary: fc.nat(99).map((pick): Action => ({ kind: 'openAny', pick })) },
    { weight: 8, arbitrary: fc.nat(99).map((pick): Action => ({ kind: 'buzzAny', pick })) },
    { weight: 2, arbitrary: simple('skipBuzzer') },
    { weight: 3, arbitrary: simple('reveal') },
    { weight: 2, arbitrary: simple('closeQuestion') },
    { weight: 2, arbitrary: simple('startAnswerTimer') },
    { weight: 1, arbitrary: simple('showFinale') },
    { weight: 1, arbitrary: simple('hideFinale') },
    {
      weight: 2,
      arbitrary: host(
        fc
          .integer({ min: 0, max: quiz.rounds.length })
          .map((roundIndex) => ({ type: 'switchRound', roundIndex })),
      ),
    },
    {
      weight: 1,
      arbitrary: host(playerId.map((contestantId) => ({ type: 'setTurn', contestantId }))),
    },
    {
      weight: 1,
      arbitrary: host(
        fc
          .record({
            contestantId: playerId,
            delta: fc.integer({ min: -500, max: 500 }).filter((d) => d !== 0),
          })
          .map((c) => ({ type: 'adjustScore', ...c })),
      ),
    },
    {
      weight: 2,
      arbitrary: host(
        fc.integer({ min: 0, max: 4 }).map((step) => ({ type: 'setImageStep', step })),
      ),
    },
    {
      weight: 3,
      arbitrary: host(
        fc
          .record({
            slot: fc.constantFrom('prompt' as const, 'answer' as const),
            action: fc.constantFrom(
              'play' as const,
              'pause' as const,
              'restart' as const,
              'seek' as const,
            ),
            posMs: fc.integer({ min: 0, max: 40_000 }),
          })
          .map((c) => ({ type: 'media', ...c })),
      ),
    },
    { weight: 1, arbitrary: host(playerId.map((id) => ({ type: 'kick', playerId: id }))) },
    { weight: 3, arbitrary: playerId.map((id): Action => ({ kind: 'connect', playerId: id })) },
    { weight: 3, arbitrary: playerId.map((id): Action => ({ kind: 'disconnect', playerId: id })) },
    {
      weight: 4,
      arbitrary: fc
        .constantFrom(0, 500, 5_000, 14_999, 15_000, 29_999, 30_000, 60_000)
        .map((ms): Action => ({ kind: 'advance', ms })),
    },
    { weight: 3, arbitrary: fc.constant<Action>({ kind: 'undo' }) },
  );
}

export interface RandomGame {
  session: GameSession;
  now: number;
}

/** A running game with 3–4 players, solo or in two teams. */
export function startRandomGame(
  quiz: QuizDoc,
  options: { seed: number; teams: boolean; players: number },
): RandomGame {
  const game: RandomGame = {
    session: new GameSession({ state: createGame({ seed: options.seed, now: 0 }), quiz }),
    now: 0,
  };
  const system: Actor = { role: 'system', userId: null };
  for (const id of PLAYER_IDS.slice(0, options.players)) {
    game.session.dispatch(
      { type: 'connected', player: { id, name: id, avatarUrl: null } },
      system,
      game.now,
    );
  }
  const host: Actor = { role: 'host', userId: 'host' };
  if (options.teams) game.session.dispatch({ type: 'setMode', mode: 'teams' }, host, game.now);
  game.session.dispatch({ type: 'startGame' }, host, game.now);
  return game;
}

export function applyAction(game: RandomGame, action: Action): EngineResult {
  const session = game.session;
  switch (action.kind) {
    case 'host': {
      // In team mode, contestant commands address teams.
      let command = action.command;
      if (
        (command.type === 'setTurn' || command.type === 'adjustScore') &&
        session.state.mode === 'teams'
      ) {
        const team = session.state.players[command.contestantId]?.teamId ?? command.contestantId;
        command = { ...command, contestantId: team };
      }
      return session.dispatch(command, { role: 'host', userId: 'host' }, game.now);
    }
    case 'buzz': {
      const window = session.state.progress.question?.buzzWindow;
      const windowId = window ? window.id - (action.stale ? 1 : 0) : 0;
      return session.dispatch(
        { type: 'buzz', windowId },
        { role: 'player', userId: action.playerId },
        game.now,
      );
    }
    case 'openAny': {
      const state = session.state;
      const round = session.quiz.rounds[state.progress.roundIndex];
      const free = (round?.categories ?? [])
        .flatMap((category) => category.questions.map((q) => q.id))
        .filter((id) => !(id in state.progress.tiles));
      const questionId = free.length > 0 ? free[action.pick % free.length]! : 'none';
      return session.dispatch(
        { type: 'openTile', questionId },
        { role: 'host', userId: 'host' },
        game.now,
      );
    }
    case 'buzzAny': {
      const state = session.state;
      const question = state.progress.question;
      const eligible = activePlayers(state).filter((p) => {
        const contestant = contestantOfPlayer(state, p.id);
        return (
          isPlayerPresent(p) && contestant !== null && !question?.attempted.includes(contestant)
        );
      });
      const player = eligible[action.pick % Math.max(1, eligible.length)];
      return session.dispatch(
        { type: 'buzz', windowId: question?.buzzWindow?.id ?? 0 },
        { role: 'player', userId: player?.id ?? 'nobody' },
        game.now,
      );
    }
    case 'connect':
      return session.dispatch(
        {
          type: 'connected',
          player: { id: action.playerId, name: action.playerId, avatarUrl: null },
        },
        { role: 'system', userId: null },
        game.now,
      );
    case 'disconnect':
      return session.dispatch(
        { type: 'disconnected', playerId: action.playerId },
        { role: 'system', userId: null },
        game.now,
      );
    case 'advance':
      game.now += action.ms;
      return session.dispatch({ type: 'tick' }, { role: 'system', userId: null }, game.now);
    case 'undo':
      return session.undo(game.now);
  }
}

export function snapshot(state: GameState): string {
  return JSON.stringify(state);
}
