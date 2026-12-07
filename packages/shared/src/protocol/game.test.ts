import { describe, expect, it } from 'vitest';
import { createJoinCode } from '../ids';
import {
  GameCmdPayload,
  GameJoinPayload,
  JOIN_CODE_ALPHABET,
  JOIN_CODE_LENGTH,
  JoinCode,
} from './game';

describe('join codes', () => {
  it('are made of unambiguous characters', () => {
    expect(JOIN_CODE_ALPHABET).toHaveLength(32);
    expect(JOIN_CODE_ALPHABET).not.toMatch(/[01IO]/);
    const codes = Array.from({ length: 200 }, () => createJoinCode());
    for (const code of codes) {
      expect(code).toHaveLength(JOIN_CODE_LENGTH);
      expect(JoinCode.parse(code)).toBe(code);
    }
    expect(new Set(codes).size).toBeGreaterThan(190);
  });

  it('accept what people type and refuse what cannot be a code', () => {
    expect(JoinCode.parse(' ab3-k7q ')).toBe('AB3K7Q');
    expect(JoinCode.parse('ab3 k7q')).toBe('AB3K7Q');
    expect(JoinCode.safeParse('AB3K7').success).toBe(false);
    expect(JoinCode.safeParse('AB3K7QX').success).toBe(false);
    // 0, O, 1 and I are never part of a code.
    expect(JoinCode.safeParse('AB3K70').success).toBe(false);
    expect(JoinCode.safeParse('AB3K7I').success).toBe(false);
    expect(JoinCode.safeParse('x'.repeat(40)).success).toBe(false);
  });
});

describe('game payloads', () => {
  it('normalize the code of a join', () => {
    expect(GameJoinPayload.parse({ code: 'ab3k7q', as: 'spectator' })).toEqual({
      code: 'AB3K7Q',
      as: 'spectator',
    });
    expect(GameJoinPayload.safeParse({ code: 'AB3K7Q', as: 'host' }).success).toBe(false);
  });

  it('accept host and player commands only', () => {
    const gameId = '11111111-1111-4111-8111-111111111111';
    expect(GameCmdPayload.parse({ gameId, rev: 3, cmd: { type: 'judge', correct: true } })).toEqual(
      { gameId, rev: 3, cmd: { type: 'judge', correct: true } },
    );
    expect(GameCmdPayload.parse({ gameId, cmd: { type: 'buzz', windowId: 2 } }).cmd).toEqual({
      type: 'buzz',
      windowId: 2,
    });
    expect(GameCmdPayload.safeParse({ gameId, cmd: { type: 'connected' } }).success).toBe(false);
    expect(GameCmdPayload.safeParse({ gameId, cmd: { type: 'tick' } }).success).toBe(false);
    expect(GameCmdPayload.safeParse({ gameId: 'x', cmd: { type: 'reveal' } }).success).toBe(false);
  });
});
