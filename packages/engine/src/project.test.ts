import { describe, expect, it } from 'vitest';
import { buildQuiz, fixtureMediaInfo } from './testing/fixtures';
import { scenario } from './testing/scenario';

function mediaGame() {
  const quiz = buildQuiz({ media: true });
  const s = scenario({ quiz });
  s.session.media = fixtureMediaInfo(quiz);
  return s.join('anna', 'ben', 'carl').start({ turn: 'anna' });
}

describe('player view', () => {
  it('shows the board of the current round without question ids', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).playRight('r0c0q0');
    const view = s.playerView('ben');
    expect(view).toMatchObject({
      role: 'player',
      status: 'running',
      roundIndex: 0,
      roundCount: 2,
      roundName: '«R:r0»',
      turn: 'ben',
      question: null,
      you: { playerId: 'ben', contestantId: 'ben', canBuzz: false },
    });
    expect(view.board).toEqual([
      {
        name: '«C:r0c0»',
        tiles: [
          { points: 100, used: true },
          { points: 200, used: false },
        ],
      },
      {
        name: '«C:r0c1»',
        tiles: [
          { points: 100, used: false },
          { points: 200, used: false },
        ],
      },
    ]);
    expect(view.contestants).toEqual([
      { id: 'anna', name: 'anna', color: '#ff6b6b', score: 100, present: true },
      { id: 'ben', name: 'ben', color: '#4fd1c5', score: 0, present: true },
    ]);
    expect(JSON.stringify(view)).not.toMatch(/r\dc\dq\d/);
  });

  it('shows the open question but neither answer nor notes', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).open('r0c1q1');
    const question = s.playerView('ben').question;
    expect(question).toMatchObject({
      categoryName: '«C:r0c1»',
      categoryIndex: 1,
      rowIndex: 1,
      points: 200,
      phase: 'answer',
      by: 'anna',
      prompt: { text: '«P:r0c1q1»', image: null, clip: null, playback: null },
      answer: null,
    });
    expect(JSON.stringify(s.playerView('ben'))).not.toMatch(/«[AN]:/);
    s.reveal();
    expect(s.playerView('ben').question?.answer?.text).toBe('«A:r0c1q1»');
  });

  it('lets only eligible players buzz', () => {
    const s = scenario().join('anna', 'ben', 'carl').start({ turn: 'anna' }).open('r0c0q0').wrong();
    expect(s.playerView('anna').you?.canBuzz).toBe(false);
    expect(s.playerView('ben').you?.canBuzz).toBe(true);
    expect(s.playerView('ben').question?.buzzWindow?.id).toBe(1);
    expect(s.playerView(null).you).toBeNull();
    s.buzz('ben');
    expect(s.playerView('carl').you?.canBuzz).toBe(false);
    expect(s.playerView('carl').question?.attempts).toEqual([
      { contestantId: 'anna', playerId: 'anna', kind: 'turn', correct: false, delta: -50 },
    ]);
  });

  it('treats spectators and kicked players alike', () => {
    const s = scenario().join('anna', 'ben').start().kick('ben');
    expect(s.playerView('ben')).toMatchObject({ role: 'spectator', you: null });
    expect(s.playerView(null).players.map((p) => p.id)).toEqual(['anna']);
  });

  it('shows obscured image stages until the image is fully revealed', () => {
    const s = mediaGame().open('r0c0q0');
    const image = () => s.playerView('ben').question?.prompt.image;
    expect(image()).toEqual({
      url: '/m/img-p-r0c0q0/blur-3-0?s=sig',
      reveal: 'blur',
      step: 0,
      steps: 3,
      final: false,
      fullUrl: null,
    });
    s.host({ type: 'setImageStep', step: 2 });
    expect(image()?.url).toBe('/m/img-p-r0c0q0/blur-3-2?s=sig');
    s.host({ type: 'setImageStep', step: 3 });
    expect(image()).toMatchObject({ url: '/m/img-p-r0c0q0/main?s=sig', final: true });
  });

  it('describes clips with their range and playback', () => {
    const s = mediaGame().open('r0c0q0');
    expect(s.playerView('ben').question?.prompt.clip).toEqual({
      kind: 'audio',
      url: '/m/aud-p-r0c0q0/main?s=sig',
      startMs: 1000,
      endMs: 6000,
    });
    expect(s.playerView('ben').question?.prompt.playback?.status).toBe('paused');
  });

  it('omits the poster of sound-only videos', () => {
    const s = mediaGame().open('r0c0q1');
    expect(s.playerView('ben').question?.prompt.clip).toEqual({
      kind: 'video',
      url: '/m/vid-p-r0c0q1/main?s=sig',
      posterUrl: null,
      startMs: 0,
      endMs: 30_000,
      hideVideo: true,
    });
  });

  it('lists teams with their members in team mode', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl')
      .teams({ Rot: ['anna', 'carl'], Blau: ['ben'] });
    const view = s.playerView('anna');
    expect(view.teams.map((t) => [t.name, t.memberIds])).toEqual([
      ['Rot', ['anna', 'carl']],
      ['Blau', ['ben']],
    ]);
    expect(view.players.find((p) => p.id === 'carl')?.contestantId).toBe(s.team('Rot'));
    expect(view.you?.contestantId).toBe(s.team('Rot'));
  });
});

describe('host view', () => {
  it('adds the question id, the answer, notes and every round', () => {
    const s = mediaGame().open('r0c0q0');
    const view = s.hostView();
    expect(view.role).toBe('host');
    expect(view.question).toMatchObject({
      questionId: 'r0c0q0',
      hostNotes: '«N:r0c0q0»',
      answer: { text: '«A:r0c0q0»', clip: { kind: 'audio', url: '/m/aud-a-r0c0q0/main?s=sig' } },
    });
    expect(view.question?.prompt.image).toMatchObject({
      final: false,
      fullUrl: '/m/img-p-r0c0q0/main?s=sig',
    });
    expect(view.rounds.map((r) => r.name)).toEqual(['«R:r0»', '«R:r1»']);
    expect(view.rounds[1]?.categories[0]?.tiles[1]).toEqual({
      questionId: 'r1c0q1',
      points: 400,
      used: false,
    });
  });

  it('reports the result after the game ended', () => {
    const s = scenario().join('anna', 'ben').start({ turn: 'anna' }).playRight('r0c0q0').end(true);
    const view = s.hostView();
    expect(view.result).toMatchObject({ status: 'finished', recorded: true });
    expect(view.result?.standings.map((row) => [row.contestantId, row.winner])).toEqual([
      ['anna', true],
      ['ben', false],
    ]);
    expect(view.question).toBeNull();
    expect(view.finale).toBeNull();
  });
});
