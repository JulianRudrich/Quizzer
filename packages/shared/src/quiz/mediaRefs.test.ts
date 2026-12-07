import { describe, expect, it } from 'vitest';
import { docMediaIds, opMediaIds } from './mediaRefs';
import { createDinopardyTemplate } from './template';

describe('media references', () => {
  it('collects the uploads of a document, not YouTube clips', () => {
    const doc = createDinopardyTemplate();
    const [first, second] = doc.rounds[0]!.categories[0]!.questions;
    first!.prompt.image = { mediaId: 'img', reveal: 'none', steps: 4 };
    first!.answer.clip = { kind: 'audio', mediaId: 'snd' };
    second!.prompt.clip = { kind: 'youtube', videoId: 'dQw4w9WgXcQ', hideVideo: false };
    second!.answer.image = { mediaId: 'img', reveal: 'none', steps: 4 };
    expect([...docMediaIds(doc)].sort()).toEqual(['img', 'snd']);
  });

  it('collects the uploads an op brings in', () => {
    expect([
      ...opMediaIds({
        type: 'setQuestion',
        questionId: 'q',
        prompt: { image: { mediaId: 'a', reveal: 'none', steps: 4 } },
        answer: { clip: { kind: 'video', mediaId: 'b', hideVideo: true }, image: null },
      }),
    ]).toEqual(['a', 'b']);
    expect(opMediaIds({ type: 'setQuestion', questionId: 'q', prompt: { clip: null } }).size).toBe(
      0,
    );

    const round = createDinopardyTemplate().rounds[0]!;
    round.categories[1]!.questions[2]!.prompt.image = { mediaId: 'c', reveal: 'none', steps: 4 };
    expect([...opMediaIds({ type: 'addRound', index: 1, round })]).toEqual(['c']);
    expect(opMediaIds({ type: 'renameRound', roundId: round.id, name: 'x' }).size).toBe(0);
  });
});
