import { describe, expect, it } from 'vitest';
import { effectSounds } from './sounds';

describe('game sounds', () => {
  it('gives buzzes, judgements, time-outs and the finale a sound', () => {
    expect(
      effectSounds([
        { type: 'buzzWon', playerId: 'anna', contestantId: 'anna' },
        { type: 'judged', contestantId: 'anna', correct: false, delta: -100 },
        { type: 'judged', contestantId: 'ben', correct: true, delta: 100 },
        { type: 'timeUp', kind: 'answer' },
        { type: 'kicked', playerId: 'carl' },
        { type: 'finale' },
        { type: 'gameEnded', status: 'finished', recorded: true },
      ]),
    ).toEqual(['buzz', 'wrong', 'right', 'timeUp', 'finale']);
  });
});
