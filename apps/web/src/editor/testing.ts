import {
  type Ack,
  createDinopardyTemplate,
  type EditorPresence,
  type QuizDetail,
  type QuizJoinResult,
  type UserRef,
} from '@quizzer/shared';

/** Test doubles for the editor; the tests play the server. */

export { FakeSocket, type PendingRequest } from '../realtime/testing';

export const QUIZ_ID = '11111111-1111-4111-8111-111111111111';
export const anna: UserRef = { id: 'u-anna', displayName: 'Anna', avatarUrl: null };
export const ben: UserRef = { id: 'u-ben', displayName: 'Ben', avatarUrl: null };

/** Anna's quiz in the classic format with IDs id0, id1, … (round 1 is id0, its first category id1). */
export function quizDetail(overrides: Partial<QuizDetail> = {}): QuizDetail {
  let next = 0;
  return {
    id: QUIZ_ID,
    title: 'Testquiz',
    description: '',
    owner: anna,
    collaborators: [],
    playable: false,
    updatedAt: new Date(0).toISOString(),
    access: 'owner',
    doc: createDinopardyTemplate(() => `id${next++}`),
    version: 0,
    ...overrides,
  };
}

export function joinAck(
  quiz: QuizDetail = quizDetail(),
  lastBatchId = 0,
  presence: EditorPresence[] = [{ user: anna, focus: null }],
): Ack<QuizJoinResult> {
  return { ok: true, data: { quiz, lastBatchId, presence } };
}
