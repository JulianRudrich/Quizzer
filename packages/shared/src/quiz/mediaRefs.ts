import type { QuizOp, SidePatch } from './ops';
import type { QuizDoc, QuizRound, QuizSide } from './schema';

/**
 * Uploaded files a quiz refers to. YouTube clips are not uploads and do not count. The server
 * uses these to check who may reference a file and which files a quiz (or game) needs.
 */

function addSide(ids: Set<string>, side: QuizSide | SidePatch | undefined): void {
  if (!side) return;
  if (side.image) ids.add(side.image.mediaId);
  if (side.clip && side.clip.kind !== 'youtube') ids.add(side.clip.mediaId);
}

function addRound(ids: Set<string>, round: QuizRound): void {
  for (const category of round.categories) {
    for (const question of category.questions) {
      addSide(ids, question.prompt);
      addSide(ids, question.answer);
    }
  }
}

/** Every file the document uses, each once. */
export function docMediaIds(doc: QuizDoc): Set<string> {
  const ids = new Set<string>();
  for (const round of doc.rounds) addRound(ids, round);
  return ids;
}

/** The files an op puts into the document. */
export function opMediaIds(op: QuizOp): Set<string> {
  const ids = new Set<string>();
  if (op.type === 'setQuestion') {
    addSide(ids, op.prompt);
    addSide(ids, op.answer);
  } else if (op.type === 'addRound') {
    addRound(ids, op.round);
  }
  return ids;
}
