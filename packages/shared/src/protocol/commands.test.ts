import { describe, expect, it } from 'vitest';
import { HostCommand, PlayerCommand } from './commands';

describe('HostCommand', () => {
  it('parses board commands', () => {
    expect(HostCommand.parse({ type: 'openTile', questionId: 'q1' })).toEqual({
      type: 'openTile',
      questionId: 'q1',
    });
    expect(HostCommand.parse({ type: 'judge', correct: false })).toEqual({
      type: 'judge',
      correct: false,
    });
  });

  it('rejects unknown commands and extra junk types', () => {
    expect(HostCommand.safeParse({ type: 'hack' }).success).toBe(false);
    expect(HostCommand.safeParse({ type: 'judge', correct: 'yes' }).success).toBe(false);
  });

  it('rejects zero or fractional score adjustments', () => {
    expect(
      HostCommand.safeParse({ type: 'adjustScore', contestantId: 'a', delta: 0 }).success,
    ).toBe(false);
    expect(
      HostCommand.safeParse({ type: 'adjustScore', contestantId: 'a', delta: 0.5 }).success,
    ).toBe(false);
    expect(
      HostCommand.safeParse({ type: 'adjustScore', contestantId: 'a', delta: -100 }).success,
    ).toBe(true);
  });

  it('trims team names and bounds the team count', () => {
    const parsed = HostCommand.parse({
      type: 'setTeams',
      teams: [
        { id: null, name: '  Dinos  ', memberIds: ['a'] },
        { id: 't2', name: 'Raptoren', memberIds: [] },
      ],
    });
    expect(parsed.type === 'setTeams' && parsed.teams[0]?.name).toBe('Dinos');
    expect(
      HostCommand.safeParse({
        type: 'setTeams',
        teams: [{ id: null, name: 'Solo', memberIds: [] }],
      }).success,
    ).toBe(false);
    expect(HostCommand.safeParse({ type: 'renameTeam', teamId: 't1', name: '   ' }).success).toBe(
      false,
    );
  });
});

describe('PlayerCommand', () => {
  it('parses a buzz with its window id', () => {
    expect(PlayerCommand.parse({ type: 'buzz', windowId: 3 })).toEqual({
      type: 'buzz',
      windowId: 3,
    });
    expect(PlayerCommand.safeParse({ type: 'buzz' }).success).toBe(false);
  });

  it('does not accept host commands', () => {
    expect(PlayerCommand.safeParse({ type: 'judge', correct: true }).success).toBe(false);
  });
});
