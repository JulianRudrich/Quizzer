import { scenario } from '@quizzer/engine/testing';
import { describe, expect, it } from 'vitest';
import {
  addTeamCommand,
  canStart,
  filledTeams,
  memberNames,
  nextTeamName,
  removeTeamCommand,
  teamMembers,
} from './teams';

describe('team helpers', () => {
  it('names a new team after the colour the engine gives it', () => {
    const game = scenario()
      .join('anna', 'ben', 'carl')
      .teams({ Rot: ['anna'], Blau: ['ben', 'carl'] });
    // Colours count, not names: red and blue are taken (even renamed), so green is next.
    game.host({ type: 'renameTeam', teamId: game.team('Rot'), name: 'Raptoren' });
    const view = game.hostView();
    expect(nextTeamName(view.teams)).toBe('Team Grün');

    const command = addTeamCommand(view);
    expect(command).not.toBeNull();
    game.host(command!);
    const added = game.hostView().teams.at(-1)!;
    expect(added).toMatchObject({ name: 'Team Grün', color: '#68d391', memberIds: [] });
    // Everyone kept their team.
    expect(game.hostView().teams.map((team) => team.memberIds.length)).toEqual([1, 2, 0]);
  });

  it('adds teams only up to the maximum', () => {
    const game = scenario()
      .join('anna')
      .teams({ A: ['anna'], B: [], C: [], D: [], E: [] });
    expect(addTeamCommand(game.hostView())).toBeNull();
  });

  it('moves the players of a removed team to the smallest other teams', () => {
    const game = scenario()
      .join('anna', 'ben', 'carl', 'dora', 'emil')
      .teams({ Rot: ['anna'], Blau: ['ben', 'carl'], Gelb: ['dora', 'emil'] });
    const command = removeTeamCommand(game.hostView(), game.team('Gelb'));
    game.host(command!);
    const view = game.hostView();
    expect(view.teams.map((team) => team.name)).toEqual(['Rot', 'Blau']);
    // dora joins Rot (1 player); then both have 2 and emil joins the first of them.
    expect(teamMembers(view, game.team('Rot')).map((player) => player.id)).toEqual([
      'anna',
      'dora',
      'emil',
    ]);
    expect(teamMembers(view, game.team('Blau')).map((player) => player.id)).toEqual([
      'ben',
      'carl',
    ]);
    // Two teams are the minimum.
    expect(removeTeamCommand(view, game.team('Rot'))).toBeNull();
  });

  it('starts a team game only with two teams that have players', () => {
    const game = scenario()
      .join('anna', 'ben')
      .teams({ Rot: ['anna', 'ben'], Blau: [] });
    expect(filledTeams(game.hostView())).toBe(1);
    expect(canStart(game.hostView())).toBe(false);
    game.host({ type: 'assignTeam', playerId: 'ben', teamId: game.team('Blau') });
    expect(canStart(game.hostView())).toBe(true);

    expect(canStart(scenario().hostView())).toBe(false);
    expect(canStart(scenario().join('anna').hostView())).toBe(true);
  });

  it('lists the players behind a team, and nobody behind a solo contestant', () => {
    const teams = scenario()
      .join('anna', 'ben')
      .teams({ Rot: ['anna', 'ben'], Blau: [] });
    expect(memberNames(teams.hostView(), teams.team('Rot'))).toEqual(['anna', 'ben']);
    const solo = scenario().join('anna');
    expect(memberNames(solo.hostView(), 'anna')).toEqual([]);
  });
});
