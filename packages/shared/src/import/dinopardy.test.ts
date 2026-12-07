import { describe, expect, it } from 'vitest';
import { QuizDoc } from '../quiz/schema';
import { DINOPARDY_CATEGORIES } from '../quiz/template';
import { sequentialIds } from '../testing/quiz';
import { importDinopardy, type LegacyImport, withImportedMedia } from './dinopardy';

const JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQ==';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';
const MP3 = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAAD';

/** A file as the export snippet writes it. */
function exportFile(content: { data?: unknown; images?: unknown; audio?: unknown }) {
  return {
    format: 'dinopardy-export',
    version: 1,
    exportedAt: '2026-12-01T20:00:00.000Z',
    data: null,
    images: null,
    audio: {},
    ...content,
  };
}

function board(overrides: Record<string, unknown> = {}, index = 0) {
  return { cats: [...DINOPARDY_CATEGORIES[index]!], q: {}, a: {}, aud: {}, ...overrides };
}

function imported(input: unknown): LegacyImport {
  const result = importDinopardy(input, sequentialIds());
  if (!result.ok) throw new Error(`import refused: ${result.code}`);
  return result.value;
}

function question(value: LegacyImport, round: number, category: number, row: number) {
  return value.doc.rounds[round]!.categories[category]!.questions[row]!;
}

describe('importDinopardy', () => {
  it('maps both boards with their points, categories, questions and answers', () => {
    const value = imported(
      exportFile({
        data: {
          boards: [
            board({
              cats: ['Dinos', '  ', 'Musik', 'Filme', 'Sport', 'Essen'],
              q: { '0-200': 'Wer war der König der Echsen?', '2-300': '  Welches Lied ist das?  ' },
              a: { '0-200': ' T-Rex ' },
              aud: { '2-300': { name: 'jurassic.mp3', size: 2048 } },
            }),
            board({ cats: ['A', 'B', 'C', 'D', 'E', 'F'], q: { '5-500': 'Die letzte Frage' } }, 1),
          ],
        },
        images: { boards: [{ '0-200': JPEG }, {}] },
        audio: { '0:2-300': MP3 },
      }),
    );

    expect(QuizDoc.parse(value.doc)).toEqual(value.doc);
    expect(value.doc.rounds.map((round) => [round.name, round.rowPoints])).toEqual([
      ['Runde 1', [200, 300, 400, 500]],
      ['Runde 2', [400, 600, 800, 1000]],
    ]);
    expect(value.doc.rounds[0]!.categories.map((category) => category.name)).toEqual([
      'Dinos',
      'Kategorie 2',
      'Musik',
      'Filme',
      'Sport',
      'Essen',
    ]);
    expect(question(value, 0, 0, 0).prompt.text).toBe('Wer war der König der Echsen?');
    expect(question(value, 0, 0, 0).answer.text).toBe('T-Rex');
    expect(question(value, 0, 2, 1).prompt.text).toBe('Welches Lied ist das?');
    // "5-500" is the last row of the last category, worth 1000 on board 2.
    expect(question(value, 1, 5, 3).prompt.text).toBe('Die letzte Frage');

    expect(value.assets).toEqual([
      {
        id: 'image-1',
        kind: 'image',
        dataUrl: JPEG,
        mime: 'image/jpeg',
        name: 'Dinos 200.jpg',
        bytes: 16,
      },
      {
        id: 'audio-2',
        kind: 'audio',
        dataUrl: MP3,
        mime: 'audio/mpeg',
        name: 'jurassic.mp3',
        bytes: 21,
      },
    ]);
    expect(value.placements).toEqual([
      { questionId: question(value, 0, 0, 0).id, slot: 'image', assetId: 'image-1' },
      { questionId: question(value, 0, 2, 1).id, slot: 'clip', assetId: 'audio-2' },
    ]);
    expect(value.warnings).toEqual([]);
    expect(value.stats).toEqual({
      rounds: 2,
      categories: 12,
      fields: 48,
      questions: 3,
      answers: 1,
      images: 1,
      clips: 1,
    });
  });

  it('leaves out an untouched board 2, but not one with its own categories', () => {
    const untouched = imported(
      exportFile({ data: { boards: [board({ q: { '0-200': 'Frage' } }), board({}, 1)] } }),
    );
    expect(untouched.doc.rounds).toHaveLength(1);
    expect(untouched.stats.fields).toBe(24);

    const renamed = imported(
      exportFile({
        data: {
          boards: [
            board({ q: { '0-200': 'Frage' } }),
            board({ cats: ['Neu', ...DINOPARDY_CATEGORIES[1].slice(1)] }, 1),
          ],
        },
      }),
    );
    expect(renamed.doc.rounds).toHaveLength(2);
    expect(renamed.doc.rounds[1]!.categories[0]!.name).toBe('Neu');
  });

  it('reads the older format with only board 1 and a flat image map', () => {
    const value = imported(
      exportFile({
        data: {
          cats: ['Eins', 'Zwei', 'Drei', 'Vier', 'Fünf', 'Sechs'],
          q: { '1-400': 'Was zeigt das Bild?' },
          // The older format had neither answers nor MP3s.
          a: { '1-400': 'ignoriert' },
        },
        images: { '1-400': PNG },
      }),
    );
    expect(value.doc.rounds).toHaveLength(1);
    expect(value.doc.rounds[0]!.categories[1]!.name).toBe('Zwei');
    const field = question(value, 0, 1, 2);
    expect(field.prompt.text).toBe('Was zeigt das Bild?');
    expect(field.answer.text).toBe('');
    expect(value.assets.map((asset) => asset.name)).toEqual(['Zwei 400.png']);
    expect(value.placements).toEqual([{ questionId: field.id, slot: 'image', assetId: 'image-1' }]);
  });

  it('takes images on their own as content and keeps the default categories', () => {
    const value = imported(exportFile({ images: { boards: [{ '0-300': JPEG }] } }));
    expect(value.doc.rounds[0]!.categories.map((c) => c.name)).toEqual(DINOPARDY_CATEGORIES[0]);
    expect(value.stats.images).toBe(1);
  });

  it('uploads a picture used on several fields once', () => {
    const value = imported(
      exportFile({
        data: { boards: [board({ q: { '0-200': 'a', '3-500': 'b' } })] },
        images: { boards: [{ '0-200': JPEG, '3-500': JPEG, '4-300': PNG }] },
      }),
    );
    expect(value.assets.map((asset) => asset.id)).toEqual(['image-1', 'image-2']);
    expect(value.placements.map((p) => p.assetId)).toEqual(['image-1', 'image-1', 'image-2']);
    expect(value.stats.images).toBe(3);
  });

  it('warns about missing, unreadable and oversized media and leaves them out', () => {
    const huge = `data:image/jpeg;base64,${'A'.repeat(21_000_000)}`;
    const value = imported(
      exportFile({
        data: {
          boards: [
            board({
              q: { '0-200': 'Frage' },
              aud: {
                '0-200': { name: 'weg.mp3', size: 10 },
                '0-300': { name: 'kaputt.mp3', size: 10 },
              },
            }),
          ],
        },
        images: {
          boards: [
            {
              '1-200': 'nicht-base64',
              '1-300': 'data:image/svg+xml;base64,PHN2Zz4=',
              '1-400': huge,
            },
          ],
        },
        // Only an MP3 without its field is in the database: the old game never played it.
        audio: { '0:0-300': 'data:audio/mpeg,ohne-base64', '0:5-500': MP3 },
      }),
    );
    expect(value.warnings).toEqual([
      { code: 'audioMissing', round: 1, category: 'Geschichte', points: 200 },
      { code: 'audioInvalid', round: 1, category: 'Geschichte', points: 300 },
      { code: 'imageInvalid', round: 1, category: 'Geografie', points: 200 },
      { code: 'imageInvalid', round: 1, category: 'Geografie', points: 300 },
      { code: 'imageTooLarge', round: 1, category: 'Geografie', points: 400 },
    ]);
    expect(value.assets).toEqual([]);
    expect(value.placements).toEqual([]);
  });

  it('shortens overlong texts to the limit', () => {
    const value = imported(
      exportFile({
        data: { boards: [board({ q: { '0-200': 'x'.repeat(1200) }, a: { '0-200': 'kurz' } })] },
      }),
    );
    expect(question(value, 0, 0, 0).prompt.text).toHaveLength(1000);
    expect(question(value, 0, 0, 0).answer.text).toBe('kurz');
    expect(value.warnings).toEqual([
      { code: 'textShortened', round: 1, category: 'Geschichte', points: 200 },
    ]);
    expect(QuizDoc.safeParse(value.doc).success).toBe(true);
  });

  it('skips a board in a format the old app ignored as well', () => {
    const value = imported(
      exportFile({
        data: {
          boards: [
            { cats: ['nur', 'zwei'], q: { '0-200': 'verloren' } },
            board({ q: { '0-200': 'bleibt' } }, 1),
          ],
        },
      }),
    );
    expect(value.warnings).toEqual([{ code: 'boardSkipped', round: 1 }]);
    expect(value.doc.rounds.map((round) => round.categories[0]!.name)).toEqual([
      'Geschichte',
      'Allgemeinwissen',
    ]);
    expect(question(value, 0, 0, 0).prompt.text).toBe('');
    expect(question(value, 1, 0, 0).prompt.text).toBe('bleibt');
  });

  it('refuses files that are not exports, and exports without a quiz', () => {
    for (const input of [
      null,
      'text',
      [],
      {},
      { format: 'other', version: 1 },
      { ...exportFile({}), version: 2 },
    ]) {
      expect(importDinopardy(input)).toEqual({ ok: false, code: 'NOT_AN_EXPORT' });
    }
    expect(importDinopardy(exportFile({}))).toEqual({ ok: false, code: 'EMPTY' });
    expect(
      importDinopardy(
        exportFile({ data: { boards: [board({ cats: ['A', 'B', 'C', 'D', 'E', 'F'] })] } }),
      ),
    ).toEqual({ ok: false, code: 'EMPTY' });
  });
});

describe('withImportedMedia', () => {
  const value = imported(
    exportFile({
      data: {
        boards: [
          board({
            q: { '0-200': 'a', '1-200': 'b', '2-200': 'c' },
            aud: { '1-200': { name: 'a.mp3' }, '2-200': { name: 'b.mp3' } },
          }),
        ],
      },
      images: { boards: [{ '0-200': JPEG, '3-200': PNG }] },
      audio: { '0:1-200': MP3, '0:2-200': `${MP3}AA` },
    }),
  );

  it('puts the uploaded files in place and leaves out the rest', () => {
    expect(value.assets.map((asset) => asset.id)).toEqual([
      'image-1',
      'audio-2',
      'audio-3',
      'image-4',
    ]);
    const doc = withImportedMedia(
      value.doc,
      value.placements,
      new Map([
        ['image-1', { id: 'm-image', kind: 'image' as const }],
        ['audio-2', { id: 'm-audio', kind: 'audio' as const }],
        // A video where the old app had an MP3: only its sound plays.
        ['audio-3', { id: 'm-video', kind: 'video' as const }],
        // image-4 failed to upload.
      ]),
    );
    expect(QuizDoc.parse(doc)).toEqual(doc);
    const prompts = doc.rounds[0]!.categories.slice(0, 4).map((c) => c.questions[0]!.prompt);
    expect(prompts).toEqual([
      { text: 'a', image: { mediaId: 'm-image', reveal: 'none', steps: 4 } },
      { text: 'b', clip: { kind: 'audio', mediaId: 'm-audio' } },
      { text: 'c', clip: { kind: 'video', mediaId: 'm-video', hideVideo: true } },
      { text: '' },
    ]);
    // The plan itself stays as it was.
    expect(value.doc.rounds[0]!.categories[0]!.questions[0]!.prompt.image).toBeUndefined();
  });

  it('leaves out files of the wrong kind', () => {
    const doc = withImportedMedia(
      value.doc,
      value.placements,
      new Map([
        ['image-1', { id: 'm-audio', kind: 'audio' as const }],
        ['audio-2', { id: 'm-image', kind: 'image' as const }],
      ]),
    );
    const prompts = doc.rounds[0]!.categories.slice(0, 2).map((c) => c.questions[0]!.prompt);
    expect(prompts).toEqual([{ text: 'a' }, { text: 'b' }]);
  });
});
