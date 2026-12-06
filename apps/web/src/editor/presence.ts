import { type EditorFocus, PLAYER_COLORS, type QuizDoc, type UserRef } from '@quizzer/shared';

/** A user's color in the editor; the same on every screen. */
export function presenceColor(userId: string): string {
  let hash = 0;
  for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return PLAYER_COLORS[Math.abs(hash) % PLAYER_COLORS.length]!;
}

export function focusKey(focus: EditorFocus): string {
  return 'id' in focus ? `${focus.kind}:${focus.id}` : focus.kind;
}

/** The round a focus lies in, if it lies in one. */
export function roundOfFocus(doc: QuizDoc, focus: EditorFocus): string | null {
  switch (focus.kind) {
    case 'round':
      return focus.id;
    case 'category':
      return (
        doc.rounds.find((round) => round.categories.some((c) => c.id === focus.id))?.id ?? null
      );
    case 'question':
      return (
        doc.rounds.find((round) =>
          round.categories.some((c) => c.questions.some((q) => q.id === focus.id)),
        )?.id ?? null
      );
    default:
      return null;
  }
}

export const names = (users: readonly UserRef[]) => users.map((u) => u.displayName).join(', ');
