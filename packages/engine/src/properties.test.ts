import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { projectForHost, projectForPlayer } from './project';
import { invariantViolations, secrecyLeaks } from './testing/checks';
import { buildQuiz, fixtureMediaInfo, projectionContext } from './testing/fixtures';
import { actionArbitrary, applyAction, PLAYER_IDS, startRandomGame } from './testing/random';

const quiz = buildQuiz({
  media: true,
  rounds: [
    { categories: 2, rowPoints: [100, 200] },
    { categories: 2, rowPoints: [200, 400] },
    { categories: 1, rowPoints: [500] },
  ],
});
const media = fixtureMediaInfo(quiz);
const ctx = projectionContext(quiz, media);

/** Long action sequences: fast-check's default size would keep arrays at about ten items. */
const actions = (maxLength: number) =>
  fc.array(actionArbitrary(quiz), { minLength: Math.floor(maxLength / 3), maxLength, size: 'max' });

const gameSetup = fc.record({
  seed: fc.integer({ min: 0, max: 2 ** 31 - 1 }),
  teams: fc.boolean(),
  players: fc.integer({ min: 3, max: 4 }),
});

describe('engine properties', () => {
  it('keeps its invariants under random play', () => {
    fc.assert(
      fc.property(gameSetup, actions(120), (setup, actions) => {
        const game = startRandomGame(quiz, setup);
        game.session.media = media;
        expect(invariantViolations(game.session.state, quiz)).toEqual([]);
        for (const action of actions) {
          const before = game.session.state;
          const result = applyAction(game, action);
          if (!result.ok || !result.changed) expect(game.session.state).toBe(before);
          expect(invariantViolations(game.session.state, quiz), JSON.stringify(action)).toEqual([]);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('never shows players or spectators anything secret', () => {
    fc.assert(
      fc.property(gameSetup, actions(120), (setup, actions) => {
        const game = startRandomGame(quiz, setup);
        game.session.media = media;
        for (const action of actions) {
          applyAction(game, action);
          const state = game.session.state;
          for (const viewer of [...PLAYER_IDS, null]) {
            const view = projectForPlayer(state, ctx, viewer);
            expect(
              secrecyLeaks(view, state, quiz),
              `${viewer ?? 'spectator'} after ${JSON.stringify(action)}`,
            ).toEqual([]);
          }
        }
      }),
      { numRuns: 300 },
    );
  });

  it('only ever reports scores that the host view agrees with', () => {
    fc.assert(
      fc.property(gameSetup, actions(60), (setup, actions) => {
        const game = startRandomGame(quiz, setup);
        game.session.media = media;
        for (const action of actions) applyAction(game, action);
        const state = game.session.state;
        const hostScores = projectForHost(state, ctx).contestants;
        const playerScores = projectForPlayer(state, ctx, null).contestants;
        expect(playerScores).toEqual(hostScores);
      }),
      { numRuns: 100 },
    );
  });

  it('replays identically from the same seed and actions', () => {
    fc.assert(
      fc.property(gameSetup, actions(60), (setup, actions) => {
        const run = () => {
          const game = startRandomGame(quiz, setup);
          game.session.media = media;
          for (const action of actions) applyAction(game, action);
          return game.session.state;
        };
        expect(run()).toEqual(run());
      }),
      { numRuns: 50 },
    );
  });
});
