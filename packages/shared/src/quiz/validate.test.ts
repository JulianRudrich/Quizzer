import { describe, expect, it } from 'vitest';
import { editableQuiz } from '../testing/quiz';
import type { QuizDoc, QuizSide } from './schema';
import { type MediaStatus, validateForPlay } from './validate';

function docWith(prompt: Partial<QuizSide>, answer: Partial<QuizSide> = { text: 'A' }): QuizDoc {
  const doc = editableQuiz().doc;
  const question = doc.rounds[1]!.categories[2]!.questions[3]!;
  question.prompt = { text: '', ...prompt };
  question.answer = { text: '', ...answer };
  return doc;
}

const where = (doc: QuizDoc) => ({
  roundIndex: 1,
  categoryIndex: 2,
  rowIndex: 3,
  questionId: doc.rounds[1]!.categories[2]!.questions[3]!.id,
});

const ready = (kind: MediaStatus['kind'], durationMs: number | null = null): MediaStatus => ({
  kind,
  status: 'ready',
  durationMs,
});

describe('validateForPlay', () => {
  it('refuses a quiz without any question and warns about every empty side', () => {
    const { errors, warnings } = validateForPlay(editableQuiz().doc);
    expect(errors).toEqual([{ level: 'error', code: 'NO_CONTENT' }]);
    // 2 rounds × 6 categories × 4 rows, prompt and answer each.
    expect(warnings).toHaveLength(96);
    expect(warnings[0]).toMatchObject({
      code: 'EMPTY_PROMPT',
      roundIndex: 0,
      categoryIndex: 0,
      rowIndex: 0,
      side: 'prompt',
    });
  });

  it('one question with content makes the quiz playable', () => {
    const doc = docWith({ text: 'Frage?' });
    expect(validateForPlay(doc).errors).toEqual([]);
    expect(validateForPlay(doc).warnings).toHaveLength(94);
  });

  it('treats whitespace as empty and media as content', () => {
    expect(validateForPlay(docWith({ text: '  \n' })).errors[0]?.code).toBe('NO_CONTENT');
    const doc = docWith({ image: { mediaId: 'img', reveal: 'none', steps: 4 } });
    expect(validateForPlay(doc, { img: ready('image') }).errors).toEqual([]);
  });

  it('reports missing, unfinished, failed and mismatched media where they are', () => {
    const image = { mediaId: 'img', reveal: 'none' as const, steps: 4 };
    const doc = docWith({ text: 'Frage?', image });
    const codeFor = (media: Record<string, MediaStatus>) => validateForPlay(doc, media).errors;

    expect(codeFor({})).toEqual([
      { level: 'error', code: 'MEDIA_MISSING', ...where(doc), side: 'prompt' },
    ]);
    expect(codeFor({ img: { ...ready('image'), status: 'processing' } })[0]?.code).toBe(
      'MEDIA_PROCESSING',
    );
    expect(codeFor({ img: { ...ready('image'), status: 'failed' } })[0]?.code).toBe('MEDIA_FAILED');
    expect(codeFor({ img: ready('audio') })[0]?.code).toBe('MEDIA_KIND');
    expect(codeFor({ img: ready('image') })).toEqual([]);
  });

  it('checks answer media too', () => {
    const doc = docWith(
      { text: 'Frage?' },
      { clip: { kind: 'video', mediaId: 'vid', hideVideo: false } },
    );
    expect(validateForPlay(doc).errors).toEqual([
      { level: 'error', code: 'MEDIA_MISSING', ...where(doc), side: 'answer' },
    ]);
  });

  it('checks clip ranges against the length of the file', () => {
    const check = (startMs: number | undefined, endMs: number | undefined) => {
      const clip = { kind: 'audio' as const, mediaId: 'aud', startMs, endMs };
      const result = validateForPlay(docWith({ text: 'Frage?', clip }), {
        aud: ready('audio', 10_000),
      });
      return [...result.errors, ...result.warnings]
        .filter((issue) => issue.code.startsWith('CLIP'))
        .map((issue) => `${issue.level}:${issue.code}`);
    };
    expect(check(2_000, 8_000)).toEqual([]);
    expect(check(10_000, undefined)).toEqual(['error:CLIP_START']);
    expect(check(0, 10_400)).toEqual([]);
    expect(check(0, 11_000)).toEqual(['warning:CLIP_END']);
  });

  it('does not check YouTube clips against uploaded media', () => {
    const doc = docWith({
      text: 'Frage?',
      clip: { kind: 'youtube', videoId: 'dQw4w9WgXcQ', hideVideo: true, startMs: 5000 },
    });
    expect(validateForPlay(doc).errors).toEqual([]);
  });
});
