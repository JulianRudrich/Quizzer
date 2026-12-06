import { TEAM_PRESETS } from '@quizzer/shared';
import { describe, expect, it } from 'vitest';
import { computePlayerResults } from './scoring';
import { scenario } from './testing/scenario';
import { GRACE_MS } from './timers';

const teamOf = (s: ReturnType<typeof scenario>, playerId: string) =>
  s.state.players[playerId]?.teamId;

describe('team setup in the lobby', () => {
  it('creates two teams and deals the players alternately', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl', 'dora')
      .host({ type: 'setMode', mode: 'teams' });
    expect(s.state.teams.map((t) => [t.name, t.color])).toEqual([
      [TEAM_PRESETS[0].name, TEAM_PRESETS[0].color],
      [TEAM_PRESETS[1].name, TEAM_PRESETS[1].color],
    ]);
    const [red, blue] = s.state.teams.map((t) => t.id);
    expect(['anna', 'ben', 'carl', 'dora'].map((id) => teamOf(s, id))).toEqual([
      red,
      blue,
      red,
      blue,
    ]);
  });

  it('puts newcomers into the smallest team', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .host({ type: 'setMode', mode: 'teams' })
      .join('dora');
    expect(teamOf(s, 'dora')).toBe(s.state.teams[1]?.id);
  });

  it('replaces the teams in one go and validates the assignment', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .teams({ Dinos: ['anna'], Raptoren: ['ben'], Echsen: ['carl'] });
    expect(s.state.teams.map((t) => t.name)).toEqual(['Dinos', 'Raptoren', 'Echsen']);
    expect(s.state.teams[2]?.color).toBe(TEAM_PRESETS[2].color);
    const ids = s.state.teams.map((t) => t.id);
    const setTeams = (teams: { id: string | null; name: string; memberIds: string[] }[]) =>
      s.host({ type: 'setTeams', teams });
    s.fails('INVALID_PAYLOAD', () =>
      setTeams([
        { id: ids[0]!, name: 'A', memberIds: ['anna', 'ben'] },
        { id: ids[1]!, name: 'B', memberIds: [] },
      ]),
    );
    s.fails('INVALID_PAYLOAD', () =>
      setTeams([
        { id: ids[0]!, name: 'A', memberIds: ['anna', 'ben', 'carl'] },
        { id: ids[0]!, name: 'B', memberIds: [] },
      ]),
    );
    s.fails('INVALID_PAYLOAD', () =>
      setTeams([
        { id: 'team-99', name: 'A', memberIds: ['anna', 'ben', 'carl'] },
        { id: null, name: 'B', memberIds: [] },
      ]),
    );
    s.fails('INVALID_PAYLOAD', () =>
      setTeams([
        { id: null, name: 'A', memberIds: ['anna', 'ben', 'carl', 'anna'] },
        { id: null, name: 'B', memberIds: [] },
      ]),
    );
    s.fails('INVALID_PAYLOAD', () =>
      setTeams([{ id: null, name: 'A', memberIds: ['anna', 'ben', 'carl'] }]),
    );
  });

  it('shuffles into balanced teams, reproducibly per seed', () => {
    const shuffle = (seed: number) => {
      const s = scenario({ seed })
        .join('a', 'b', 'c', 'd', 'e')
        .host({ type: 'setMode', mode: 'teams' })
        .host({ type: 'shuffleTeams' });
      return ['a', 'b', 'c', 'd', 'e'].map((id) => teamOf(s, id));
    };
    const first = shuffle(3);
    expect(shuffle(3)).toEqual(first);
    const sizes = new Map<string | null | undefined, number>();
    for (const team of first) sizes.set(team, (sizes.get(team) ?? 0) + 1);
    expect([...sizes.values()].sort()).toEqual([2, 3]);
  });

  it('lets players pick their team only while the host allows it', () => {
    const s = scenario().join('anna', 'ben').host({ type: 'setMode', mode: 'teams' });
    const blue = s.state.teams[1]!.id;
    s.fails('INVALID_PHASE', () => s.player('anna', { type: 'pickTeam', teamId: blue }));
    s.host({ type: 'setTeamPick', open: true }).player('anna', { type: 'pickTeam', teamId: blue });
    expect(teamOf(s, 'anna')).toBe(blue);
    s.fails('NOT_FOUND', () => s.player('anna', { type: 'pickTeam', teamId: 'team-99' }));
  });

  it('starts only with at least two non-empty teams and drops empty ones', () => {
    const s = scenario()
      .join('anna', 'ben')
      .teams({ Rot: ['anna', 'ben'], Blau: [] });
    s.fails('NOT_ENOUGH_PLAYERS', () => s.start());
    const t = scenario()
      .join('anna', 'ben')
      .teams({ Rot: ['anna'], Blau: ['ben'], Leer: [] })
      .start();
    expect(t.state.teams.map((team) => team.name)).toEqual(['Rot', 'Blau']);
  });

  it('keeps the seat order adjustable in the lobby', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .host({ type: 'reorderSeats', playerIds: ['carl', 'anna', 'ben'] });
    expect(s.state.seatOrder).toEqual(['carl', 'anna', 'ben']);
    s.fails('INVALID_PAYLOAD', () => s.host({ type: 'reorderSeats', playerIds: ['carl', 'anna'] }));
    s.fails('INVALID_PAYLOAD', () =>
      s.host({ type: 'reorderSeats', playerIds: ['carl', 'anna', 'anna'] }),
    );
    s.start().fails('INVALID_PHASE', () =>
      s.host({ type: 'reorderSeats', playerIds: ['anna', 'ben', 'carl'] }),
    );
  });
});

describe('playing in teams', () => {
  const game = () => {
    const s = scenario()
      .join('anna', 'ben', 'carl', 'dora')
      .teams({ Rot: ['anna', 'carl'], Blau: ['ben', 'dora'] });
    return s.start({ turn: s.team('Rot') });
  };

  it('alternates the turn between teams', () => {
    const s = game();
    const red = s.team('Rot');
    const blue = s.team('Blau');
    expect([s.turn, s.playRight('r0c0q0').turn, s.playRight('r0c0q1').turn]).toEqual([
      red,
      blue,
      red,
    ]);
    expect(s.scores()).toEqual({ [red]: 100, [blue]: 200 });
  });

  it('lets any member buzz for the team, but each team only once', () => {
    const s = game();
    const red = s.team('Rot');
    const blue = s.team('Blau');
    s.open('r0c0q1').wrong();
    s.fails('INVALID_PHASE', () => s.buzz('carl'));
    s.buzz('dora');
    expect(s.question).toMatchObject({ by: blue, buzzedBy: 'dora' });
    expect(s.fx).toEqual([{ type: 'buzzWon', playerId: 'dora', contestantId: blue }]);
    s.right();
    expect(s.scores()).toEqual({ [red]: -100, [blue]: 100 });
    expect(s.state.progress.attempts.map((a) => [a.contestantId, a.playerId, a.kind])).toEqual([
      [red, null, 'turn'],
      [blue, 'dora', 'buzz'],
    ]);
  });

  it('keeps a team present while one member is', () => {
    const s = game();
    const red = s.team('Rot');
    const blue = s.team('Blau');
    s.leave('anna');
    expect(s.turn).toBe(red);
    s.leave('carl');
    expect(s.turn).toBe(blue);
    expect(s.state.progress.displaced).toBe(red);
    s.reconnect('carl');
    expect(s.turn).toBe(red);
  });

  it('allows renaming and moving players during the game', () => {
    const s = game();
    const blue = s.team('Blau');
    s.host({ type: 'renameTeam', teamId: blue, name: '  Die Blauen ' }).host({
      type: 'assignTeam',
      playerId: 'anna',
      teamId: blue,
    });
    expect(s.state.teams[1]?.name).toBe('Die Blauen');
    expect(teamOf(s, 'anna')).toBe(blue);
    s.fails('INVALID_PHASE', () => s.host({ type: 'setMode', mode: 'solo' }));
    s.fails('INVALID_PHASE', () => s.host({ type: 'shuffleTeams' }));
  });

  it('reports the team result for every member', () => {
    const s = game().playRight('r0c0q0').end();
    const results = computePlayerResults(s.state);
    expect(
      results.map((r) => [r.playerId, r.teamName, r.score, r.rank, r.winner, r.participated]),
    ).toEqual([
      ['anna', 'Rot', 100, 1, true, true],
      ['ben', 'Blau', 0, 2, false, true],
      ['carl', 'Rot', 100, 1, true, true],
      ['dora', 'Blau', 0, 2, false, true],
    ]);
  });

  it('skips a team whose members are all gone after the grace period', () => {
    const s = game();
    const blue = s.team('Blau');
    s.playRight('r0c0q0');
    expect(s.turn).toBe(blue);
    s.disconnect('ben').disconnect('dora').advance(GRACE_MS);
    expect(s.turn).toBe(s.team('Rot'));
  });
});
