import { describe, expect, it } from 'vitest';
import { type HistoryMediaUrl, projectHistory } from './history';
import { buildQuiz, fixtureMediaInfo, youtubeIdFor } from './testing/fixtures';
import { scenario } from './testing/scenario';

const signed: HistoryMediaUrl = (mediaId, variant) => `/m/${mediaId}/${variant}?s=sig`;

/** anna misses r0c0q0 (100), ben buzzes in; anna answers r0c1q1 (200); a correction for anna. */
function soloEvening(options: { media?: boolean } = {}) {
  const quiz = buildQuiz({ media: options.media });
  const s = scenario({ quiz })
    .join('anna', 'ben', 'carl')
    .start({ turn: 'anna' })
    .open('r0c0q0')
    .wrong()
    .buzz('ben')
    .right()
    .setTurn('anna')
    .playRight('r0c1q1')
    .adjust('anna', 30)
    .end();
  return { s, quiz };
}

describe('projectHistory', () => {
  it('reports the standings, the played questions with their answers and the corrections', () => {
    const { s, quiz } = soloEvening();
    const report = projectHistory(s.state, { quiz, mediaUrl: signed });

    expect(report.standings).toEqual([
      {
        name: 'anna',
        color: s.state.players.anna!.color,
        score: 180,
        rank: 1,
        winner: true,
        members: [],
      },
      {
        name: 'ben',
        color: s.state.players.ben!.color,
        score: 50,
        rank: 2,
        winner: false,
        members: [],
      },
      {
        name: 'carl',
        color: s.state.players.carl!.color,
        score: 0,
        rank: 3,
        winner: false,
        members: [],
      },
    ]);
    expect(report.adjustments).toEqual([
      { contestant: 'anna', color: s.state.players.anna!.color, delta: 30 },
    ]);

    const [first, second] = report.rounds;
    expect(first!.name).toBe('«R:r0»');
    expect(first!.categories!.map((c) => c.name)).toEqual(['«C:r0c0»', '«C:r0c1»']);
    const [missed, unplayed] = first!.categories![0]!.questions;
    expect(missed).toEqual({
      points: 100,
      played: true,
      prompt: { text: '«P:r0c0q0»', image: null, clip: null },
      answer: { text: '«A:r0c0q0»', image: null, clip: null },
      attempts: [
        {
          contestant: 'anna',
          player: null,
          color: s.state.players.anna!.color,
          kind: 'turn',
          correct: false,
          delta: -50,
        },
        {
          contestant: 'ben',
          player: null,
          color: s.state.players.ben!.color,
          kind: 'buzz',
          correct: true,
          delta: 50,
        },
      ],
    });
    expect(unplayed).toEqual({
      points: 200,
      played: false,
      prompt: null,
      answer: null,
      attempts: [],
    });
    expect(first!.categories![1]!.questions[1]!.attempts).toEqual([
      expect.objectContaining({ contestant: 'anna', kind: 'turn', correct: true, delta: 200 }),
    ]);
    // Nobody got to round 2.
    expect(second).toEqual({ name: null, categories: null });
  });

  it('gives nothing away of questions and rounds nobody played, nor host notes', () => {
    const { s, quiz } = soloEvening({ media: true });
    const json = JSON.stringify(projectHistory(s.state, { quiz, mediaUrl: signed }));

    expect(json).not.toContain('«N:');
    expect(json).not.toContain('«R:r1»');
    expect(json).not.toContain('«C:r1');
    for (const id of ['r0c0q1', 'r0c1q0', 'r1c0q0', 'r1c0q1', 'r1c1q0', 'r1c1q1']) {
      // Texts, media IDs and YouTube IDs all contain the question ID.
      expect(json).not.toContain(id);
      expect(json).not.toContain(youtubeIdFor(id));
    }
    for (const id of ['r0c0q0', 'r0c1q1']) {
      expect(json).toContain(`«P:${id}»`);
      expect(json).toContain(`«A:${id}»`);
    }
  });

  it('links the files of played questions and leaves out files that are gone', () => {
    const { s, quiz } = soloEvening({ media: true });
    const gone = 'img-a-r0c0q0';
    const report = projectHistory(s.state, {
      quiz,
      media: fixtureMediaInfo(quiz),
      mediaUrl: (mediaId, variant) => (mediaId === gone ? null : signed(mediaId, variant)),
    });
    const question = report.rounds[0]!.categories![0]!.questions[0]!;
    const source = quiz.rounds[0]!.categories[0]!.questions[0]!;

    expect(source.prompt.image?.mediaId).toBe('img-p-r0c0q0');
    expect(question.prompt!.image).toEqual({
      url: '/m/img-p-r0c0q0/main?s=sig',
      thumbUrl: '/m/img-p-r0c0q0/thumb?s=sig',
    });
    expect(source.answer.image?.mediaId).toBe(gone);
    expect(question.answer!.image).toBeNull();
    // The first media question has an audio excerpt from 1 s to 6 s.
    expect(question.prompt!.clip).toEqual({
      kind: 'audio',
      url: '/m/aud-p-r0c0q0/main?s=sig',
      startMs: 1000,
      endMs: 6000,
    });
  });

  it('names teams and who buzzed for them', () => {
    const s = scenario()
      .join('anna', 'ben', 'carl', 'dora')
      .teams({ Rot: ['anna', 'ben'], Blau: ['carl', 'dora'] });
    const red = s.team('Rot');
    const blue = s.team('Blau');
    s.start({ turn: red }).open('r0c0q0').wrong().buzz('dora').right().end();
    const report = projectHistory(s.state, { quiz: s.quiz, mediaUrl: signed });

    expect(report.standings.map((row) => [row.name, row.score, row.winner, row.members])).toEqual([
      ['Blau', 50, true, ['carl', 'dora']],
      ['Rot', -50, false, ['anna', 'ben']],
    ]);
    const colors = Object.fromEntries(s.state.teams.map((team) => [team.id, team.color]));
    expect(report.rounds[0]!.categories![0]!.questions[0]!.attempts).toEqual([
      {
        contestant: 'Rot',
        player: null,
        color: colors[red],
        kind: 'turn',
        correct: false,
        delta: -50,
      },
      {
        contestant: 'Blau',
        player: 'dora',
        color: colors[blue],
        kind: 'buzz',
        correct: true,
        delta: 50,
      },
    ]);
  });
});
