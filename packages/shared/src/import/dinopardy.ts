import { createId, type IdFactory } from '../ids';
import { MEDIA_LIMITS, type MediaKind } from '../protocol/media';
import {
  defaultQuizSettings,
  QUIZ_LIMITS,
  QUIZ_SCHEMA_VERSION,
  type QuizDoc,
  type QuizQuestion,
  type QuizRound,
} from '../quiz/schema';
import { DINOPARDY_CATEGORIES, DINOPARDY_ROW_POINTS } from '../quiz/template';

/**
 * Import of the original Dinopardy. Its quiz lived in the game master's browser: categories,
 * questions, answers and MP3 names in localStorage "quiz-board-data", images as data URLs in
 * "quiz-board-images", the MP3s themselves in IndexedDB (see docs/legacy-rules.md). The export
 * snippet (tools/legacy-export) writes all of it into one JSON file, which this module maps
 * onto a quiz. Images and MP3s come back as assets: the browser uploads them and then puts the
 * stored files in place with `withImportedMedia`.
 */

/** Marks the files of the export snippet. */
export const DINOPARDY_EXPORT_FORMAT = 'dinopardy-export';
export const DINOPARDY_EXPORT_VERSION = 1;

/** The old boards: 6 categories each, round 2 doubles the base points. */
const CATEGORY_COUNT = 6;
const MULTIPLIERS = [1, 2] as const;

export type LegacyAssetKind = 'image' | 'audio';

/** An image or MP3 of the old quiz, to be uploaded. */
export interface LegacyAsset {
  /** Unique within one import. */
  id: string;
  kind: LegacyAssetKind;
  /** As the old app stored it (base64). */
  dataUrl: string;
  /** The type the data URL names ('' if none). */
  mime: string;
  /** File name for the editor, e.g. "Musik 300.jpg" or the MP3's own name. */
  name: string;
  /** Decoded size. */
  bytes: number;
}

/** Where an asset goes: the image or the clip of a question (the old app had no others). */
export interface LegacyPlacement {
  questionId: string;
  slot: 'image' | 'clip';
  assetId: string;
}

/** A field of the old board, for messages. */
export interface LegacyField {
  /** 1-based */
  round: number;
  category: string;
  points: number;
}

export type LegacyFieldWarning =
  /** The field has an MP3, but the export does not (another browser, cleared storage). */
  | 'audioMissing'
  /** Not an image or MP3 in a form the import can read. */
  | 'imageInvalid'
  | 'audioInvalid'
  /** Larger than uploads may be. */
  | 'imageTooLarge'
  | 'audioTooLarge'
  /** Question or answer longer than allowed; the rest is cut off. */
  | 'textShortened';

export type LegacyWarning =
  | ({ code: LegacyFieldWarning } & LegacyField)
  /** A board in a format the old app ignored as well. */
  | { code: 'boardSkipped'; round: number };

export interface LegacyStats {
  rounds: number;
  categories: number;
  /** Fields on the boards. */
  fields: number;
  /** Fields with a question text. */
  questions: number;
  answers: number;
  images: number;
  clips: number;
}

export interface LegacyImport {
  /** The quiz, still without images and clips. */
  doc: QuizDoc;
  /** Each image or MP3 once, however many fields use it. */
  assets: LegacyAsset[];
  placements: LegacyPlacement[];
  warnings: LegacyWarning[];
  stats: LegacyStats;
}

export type LegacyImportError =
  /** Not a file of the export snippet. */
  | 'NOT_AN_EXPORT'
  /** An export without any question, answer, image or MP3. */
  | 'EMPTY';

export type LegacyImportResult =
  { ok: true; value: LegacyImport } | { ok: false; code: LegacyImportError };

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function record(value: unknown): Json {
  return isRecord(value) ? value : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** One board as the old app held it in memory. */
interface LegacyBoard {
  cats: string[];
  /** Question, answer, MP3 name and image per field key. */
  q: Json;
  a: Json;
  aud: Json;
  img: Json;
}

/** `"${column}-${base points}"`, also on board 2 (e.g. "3-400"). */
function fieldKey(column: number, basePoints: number): string {
  return `${column}-${basePoints}`;
}

function validCats(cats: unknown): cats is unknown[] {
  return Array.isArray(cats) && cats.length === CATEGORY_COUNT;
}

/** The old app took `String(name)`; only text and numbers are names worth keeping. */
function catName(value: unknown): string {
  if (typeof value === 'string') return value;
  return typeof value === 'number' ? String(value) : '';
}

/**
 * The boards as the old app loaded them (Alt Z. 476–489): at most two; a board whose
 * categories are not a list of six keeps the defaults, as it did there.
 */
function loadBoards(data: unknown, images: unknown, warnings: LegacyWarning[]): LegacyBoard[] {
  const boards: LegacyBoard[] = DINOPARDY_CATEGORIES.map((cats) => ({
    cats: [...cats],
    q: {},
    a: {},
    aud: {},
    img: {},
  }));
  if (isRecord(data) && Array.isArray(data.boards)) {
    data.boards.slice(0, boards.length).forEach((raw: unknown, index) => {
      const board = boards[index]!;
      if (!isRecord(raw) || !validCats(raw.cats)) {
        if (raw != null) warnings.push({ code: 'boardSkipped', round: index + 1 });
        return;
      }
      board.cats = raw.cats.map(catName);
      board.q = record(raw.q);
      board.a = record(raw.a);
      board.aud = record(raw.aud);
    });
  } else if (isRecord(data) && validCats(data.cats)) {
    // The older format: only board 1, without answers and MP3s.
    boards[0]!.cats = data.cats.map(catName);
    boards[0]!.q = record(data.q);
  }
  if (isRecord(images) && Array.isArray(images.boards)) {
    images.boards.slice(0, boards.length).forEach((raw: unknown, index) => {
      boards[index]!.img = record(raw);
    });
  } else if (isRecord(images)) {
    // The older format: a flat map for board 1.
    boards[0]!.img = images;
  }
  return boards;
}

function hasContent(board: LegacyBoard): boolean {
  return board.cats.some((_, column) =>
    DINOPARDY_ROW_POINTS.some((base) => {
      const key = fieldKey(column, base);
      return (
        text(board.q[key]).trim() !== '' ||
        text(board.a[key]).trim() !== '' ||
        Boolean(board.img[key]) ||
        Boolean(board.aud[key])
      );
    }),
  );
}

/** Board 2 as the old app started: no content, the default categories. */
function untouched(board: LegacyBoard, index: number): boolean {
  const defaults = DINOPARDY_CATEGORIES[index];
  return (
    !hasContent(board) && defaults !== undefined && board.cats.every((c, i) => c === defaults[i])
  );
}

const BASE64_DATA_URL = /^data:([^,;]*)((?:;[^,;]*)*);base64,/i;

/** Type and decoded size of a base64 data URL; null for anything else or an empty one. */
function parseDataUrl(value: unknown): { mime: string; bytes: number } | null {
  if (typeof value !== 'string') return null;
  const match = BASE64_DATA_URL.exec(value.slice(0, 256));
  if (!match) return null;
  const payload = value.length - match[0].length;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  const bytes = Math.floor((payload * 3) / 4) - padding;
  return bytes > 0 ? { mime: (match[1] ?? '').toLowerCase(), bytes } : null;
}

const IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
]);

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

/** Cuts a text to the schema's limit without splitting a surrogate pair. */
function clamp(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const cut = value.slice(0, limit);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/**
 * Maps an export file onto a quiz: one round per board ("Runde 1", "Runde 2") with the old
 * points, empty category names as "Kategorie N", the images and MP3s on the question side. An
 * untouched board 2 is left out.
 */
export function importDinopardy(input: unknown, newId: IdFactory = createId): LegacyImportResult {
  if (
    !isRecord(input) ||
    input.format !== DINOPARDY_EXPORT_FORMAT ||
    input.version !== DINOPARDY_EXPORT_VERSION
  ) {
    return { ok: false, code: 'NOT_AN_EXPORT' };
  }
  const warnings: LegacyWarning[] = [];
  const boards = loadBoards(input.data, input.images, warnings);
  if (!boards.some(hasContent)) return { ok: false, code: 'EMPTY' };
  const audio = record(input.audio);

  const assets: LegacyAsset[] = [];
  const placements: LegacyPlacement[] = [];
  // The same picture or MP3 on several fields is uploaded once.
  const assetIds = new Map<string, string>();
  const addAsset = (
    kind: LegacyAssetKind,
    dataUrl: string,
    parsed: { mime: string; bytes: number },
    name: string,
  ): string => {
    const known = assetIds.get(`${kind}:${dataUrl}`);
    if (known) return known;
    const id = `${kind}-${assets.length + 1}`;
    assets.push({ id, kind, dataUrl, mime: parsed.mime, name, bytes: parsed.bytes });
    assetIds.set(`${kind}:${dataUrl}`, id);
    return id;
  };

  const placeImage = (questionId: string, value: unknown, field: LegacyField) => {
    const parsed = parseDataUrl(value);
    if (!parsed || !IMAGE_TYPES.has(parsed.mime)) {
      warnings.push({ code: 'imageInvalid', ...field });
    } else if (parsed.bytes > MEDIA_LIMITS.imageBytes) {
      warnings.push({ code: 'imageTooLarge', ...field });
    } else {
      const name = `${field.category} ${field.points}.${EXTENSIONS[parsed.mime] ?? 'jpg'}`;
      const assetId = addAsset('image', value as string, parsed, name);
      placements.push({ questionId, slot: 'image', assetId });
    }
  };

  const placeAudio = (questionId: string, value: unknown, meta: unknown, field: LegacyField) => {
    const parsed = value === undefined ? null : parseDataUrl(value);
    if (value === undefined) {
      warnings.push({ code: 'audioMissing', ...field });
    } else if (!parsed) {
      warnings.push({ code: 'audioInvalid', ...field });
    } else if (parsed.bytes > MEDIA_LIMITS.audioBytes) {
      warnings.push({ code: 'audioTooLarge', ...field });
    } else {
      const name = text(record(meta).name).trim() || `${field.category} ${field.points}.mp3`;
      const assetId = addAsset('audio', value as string, parsed, name);
      placements.push({ questionId, slot: 'clip', assetId });
    }
  };

  const rounds: QuizRound[] = [];
  boards.forEach((board, index) => {
    if (index > 0 && untouched(board, index)) return;
    const multiplier = MULTIPLIERS[index] ?? 1;
    rounds.push({
      id: newId(),
      name: `Runde ${index + 1}`,
      rowPoints: DINOPARDY_ROW_POINTS.map((base) => base * multiplier),
      categories: board.cats.map((raw, column) => {
        const name = clamp(raw.trim(), QUIZ_LIMITS.name) || `Kategorie ${column + 1}`;
        return {
          id: newId(),
          name,
          questions: DINOPARDY_ROW_POINTS.map((base): QuizQuestion => {
            const key = fieldKey(column, base);
            const field: LegacyField = {
              round: index + 1,
              category: name,
              points: base * multiplier,
            };
            const prompt = text(board.q[key]).trim();
            const answer = text(board.a[key]).trim();
            if (prompt.length > QUIZ_LIMITS.text || answer.length > QUIZ_LIMITS.text) {
              warnings.push({ code: 'textShortened', ...field });
            }
            const question: QuizQuestion = {
              id: newId(),
              prompt: { text: clamp(prompt, QUIZ_LIMITS.text) },
              answer: { text: clamp(answer, QUIZ_LIMITS.text) },
            };
            if (board.img[key]) placeImage(question.id, board.img[key], field);
            if (board.aud[key]) {
              placeAudio(question.id, audio[`${index}:${key}`], board.aud[key], field);
            }
            return question;
          }),
        };
      }),
    });
  });

  const questions = rounds.flatMap((round) => round.categories.flatMap((c) => c.questions));
  return {
    ok: true,
    value: {
      doc: { schemaVersion: QUIZ_SCHEMA_VERSION, settings: defaultQuizSettings(), rounds },
      assets,
      placements,
      warnings,
      stats: {
        rounds: rounds.length,
        categories: rounds.reduce((sum, round) => sum + round.categories.length, 0),
        fields: questions.length,
        questions: questions.filter((q) => q.prompt.text !== '').length,
        answers: questions.filter((q) => q.answer.text !== '').length,
        images: placements.filter((p) => p.slot === 'image').length,
        clips: placements.filter((p) => p.slot === 'clip').length,
      },
    },
  };
}

/** Whether an uploaded file fits where an asset goes. */
export function fitsPlacement(kind: MediaKind, slot: LegacyPlacement['slot']): boolean {
  return slot === 'image' ? kind === 'image' : kind !== 'image';
}

/**
 * Puts the uploaded files in place. Assets without a file (failed uploads) or with a file of
 * the wrong kind are left out.
 */
export function withImportedMedia(
  doc: QuizDoc,
  placements: readonly LegacyPlacement[],
  files: ReadonlyMap<string, { id: string; kind: MediaKind }>,
): QuizDoc {
  const next = structuredClone(doc);
  const questions = new Map<string, QuizQuestion>();
  for (const round of next.rounds) {
    for (const category of round.categories) {
      for (const question of category.questions) questions.set(question.id, question);
    }
  }
  for (const { questionId, slot, assetId } of placements) {
    const file = files.get(assetId);
    const question = questions.get(questionId);
    if (!file || !question || !fitsPlacement(file.kind, slot)) continue;
    if (slot === 'image') {
      question.prompt.image = { mediaId: file.id, reveal: 'none', steps: 4 };
    } else {
      // A video in an MP3 slot: the old game only played its sound.
      question.prompt.clip =
        file.kind === 'audio'
          ? { kind: 'audio', mediaId: file.id }
          : { kind: 'video', mediaId: file.id, hideVideo: true };
    }
  }
  return next;
}
