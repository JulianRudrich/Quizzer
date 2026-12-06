import { describe, expect, it } from 'vitest';
import { QuizClip, QuizDoc, QuizSettings } from './schema';
import { createDinopardyTemplate } from './template';

function sequentialIds() {
  let n = 0;
  return () => `id${n++}`;
}

function minimalDoc(): unknown {
  return {
    schemaVersion: 1,
    rounds: [
      {
        id: 'r1',
        rowPoints: [100],
        categories: [{ id: 'c1', questions: [{ id: 'q1' }] }],
      },
    ],
  };
}

describe('QuizDoc', () => {
  it('fills in defaults for a minimal document', () => {
    const doc = QuizDoc.parse(minimalDoc());
    expect(doc.settings).toEqual({
      maxPlayers: 6,
      answerTimerSec: 30,
      buzzer: { enabled: true, windowSec: 30 },
      scoring: { correct: 1, wrong: -0.5, buzzCorrect: 0.5, buzzWrong: -0.25 },
      turnRule: 'roundRobin',
    });
    const question = doc.rounds[0]?.categories[0]?.questions[0];
    expect(question).toEqual({ id: 'q1', prompt: { text: '' }, answer: { text: '' } });
    expect(doc.rounds[0]?.name).toBe('');
  });

  it('accepts the Dinopardy template unchanged', () => {
    const template = createDinopardyTemplate(sequentialIds());
    expect(QuizDoc.parse(template)).toEqual(template);
  });

  it('requires one question per row in every category', () => {
    const doc = minimalDoc() as { rounds: { rowPoints: number[] }[] };
    doc.rounds[0]!.rowPoints = [100, 200];
    const result = QuizDoc.safeParse(doc);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['rounds', 0, 'categories', 0, 'questions']);
  });

  it('rejects duplicate ids anywhere in the document', () => {
    const doc = minimalDoc() as { rounds: { categories: { id: string }[] }[] };
    doc.rounds[0]!.categories[0]!.id = 'r1';
    const result = QuizDoc.safeParse(doc);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('duplicate id');
  });

  it('limits rounds, categories and rows', () => {
    const template = createDinopardyTemplate(sequentialIds());
    const tooManyRounds = {
      ...template,
      rounds: Array.from({ length: 6 }, () => template.rounds[0]),
    };
    expect(QuizDoc.safeParse(tooManyRounds).success).toBe(false);
    expect(QuizDoc.safeParse({ ...template, rounds: [] }).success).toBe(false);
  });

  it('rejects unknown schema versions', () => {
    expect(QuizDoc.safeParse({ ...(minimalDoc() as object), schemaVersion: 2 }).success).toBe(
      false,
    );
  });

  it('limits text lengths', () => {
    const doc = minimalDoc() as { rounds: { categories: { questions: unknown[] }[] }[] };
    doc.rounds[0]!.categories[0]!.questions[0] = { id: 'q1', prompt: { text: 'x'.repeat(1001) } };
    expect(QuizDoc.safeParse(doc).success).toBe(false);
  });
});

describe('QuizClip', () => {
  it('accepts the three clip kinds', () => {
    expect(QuizClip.parse({ kind: 'audio', mediaId: 'm1' })).toEqual({
      kind: 'audio',
      mediaId: 'm1',
    });
    expect(QuizClip.parse({ kind: 'video', mediaId: 'm1', startMs: 1000 })).toEqual({
      kind: 'video',
      mediaId: 'm1',
      startMs: 1000,
      hideVideo: false,
    });
    expect(QuizClip.parse({ kind: 'youtube', videoId: 'dQw4w9WgXcQ', hideVideo: true }).kind).toBe(
      'youtube',
    );
  });

  it('validates YouTube ids and clip ranges', () => {
    expect(QuizClip.safeParse({ kind: 'youtube', videoId: 'nope' }).success).toBe(false);
    expect(
      QuizClip.safeParse({ kind: 'audio', mediaId: 'm1', startMs: 5000, endMs: 5000 }).success,
    ).toBe(false);
    expect(
      QuizClip.safeParse({ kind: 'audio', mediaId: 'm1', startMs: 5000, endMs: 9000 }).success,
    ).toBe(true);
    expect(QuizClip.safeParse({ kind: 'audio', mediaId: '../etc/passwd' }).success).toBe(false);
  });
});

describe('QuizSettings', () => {
  it('bounds the player count', () => {
    expect(QuizSettings.safeParse({ maxPlayers: 1 }).success).toBe(false);
    expect(QuizSettings.safeParse({ maxPlayers: 11 }).success).toBe(false);
    expect(QuizSettings.parse({ maxPlayers: 10 }).maxPlayers).toBe(10);
  });

  it('keeps partial nested settings and fills the rest', () => {
    const settings = QuizSettings.parse({ buzzer: { enabled: false }, scoring: { wrong: 0 } });
    expect(settings.buzzer).toEqual({ enabled: false, windowSec: 30 });
    expect(settings.scoring).toEqual({ correct: 1, wrong: 0, buzzCorrect: 0.5, buzzWrong: -0.25 });
  });
});
