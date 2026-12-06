import { z } from 'zod';
import { MAX_OPS_PER_BATCH, QuizOp } from '../quiz/ops';
import { QuizDoc, QuizId, QuizTitle } from '../quiz/schema';
import type { AppliedBatch } from '../quiz/sync';

/** Another member as lists and the editor show them. */
export const UserRef = z.object({
  id: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
});
export type UserRef = z.infer<typeof UserRef>;

/** owner and editor are the quiz's authors; everyone else only sees the summary. */
export const QuizAccess = z.enum(['owner', 'editor', 'none']);
export type QuizAccess = z.infer<typeof QuizAccess>;

/** What every member sees of any quiz: no questions, no answers. */
export const QuizSummary = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  owner: UserRef,
  collaborators: z.array(UserRef),
  /** Passes the play check, so a lobby can be opened. */
  playable: z.boolean(),
  updatedAt: z.string(),
  /** The caller's rights. */
  access: QuizAccess,
});
export type QuizSummary = z.infer<typeof QuizSummary>;

/** The whole quiz, for its authors only. */
export const QuizDetail = QuizSummary.extend({
  doc: QuizDoc,
  version: z.int().min(0),
});
export type QuizDetail = z.infer<typeof QuizDetail>;

/** GET /api/quizzes: all quizzes of the server, most recently changed first. */
export const QuizListResponse = z.object({ quizzes: z.array(QuizSummary) });
export type QuizListResponse = z.infer<typeof QuizListResponse>;

/** POST /api/quizzes: a new quiz in the classic Dinopardy format. */
export const CreateQuizBody = z.object({ title: QuizTitle });
export type CreateQuizBody = z.infer<typeof CreateQuizBody>;

export const CreateQuizResponse = z.object({ quiz: QuizSummary });
export type CreateQuizResponse = z.infer<typeof CreateQuizResponse>;

/** PUT and DELETE /api/quizzes/:id/collaborators/:userId */
export const CollaboratorsResponse = z.object({ collaborators: z.array(UserRef) });
export type CollaboratorsResponse = z.infer<typeof CollaboratorsResponse>;

/** GET /api/users: everyone who has logged in, for picking co-authors. */
export const UserListResponse = z.object({ users: z.array(UserRef) });
export type UserListResponse = z.infer<typeof UserListResponse>;

// Realtime (Socket.IO) -------------------------------------------------------------------------

export const AckErrorCode = z.enum([
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'INVALID_PAYLOAD',
  'RATE_LIMITED',
  'INTERNAL',
]);
export type AckErrorCode = z.infer<typeof AckErrorCode>;

/** Answer to every client request that takes an acknowledgement callback. */
export type Ack<T> = { ok: true; data: T } | { ok: false; code: AckErrorCode; message?: string };

/** Random ID of one open editor (tab); batch IDs count up per client. */
export const ClientId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'invalid client id');

const QuizRef = z.uuid();

/** What an author is working on, for the presence display. */
export const EditorFocus = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('meta') }),
  z.object({ kind: z.literal('settings') }),
  z.object({ kind: z.literal('round'), id: QuizId }),
  z.object({ kind: z.literal('category'), id: QuizId }),
  z.object({ kind: z.literal('question'), id: QuizId }),
]);
export type EditorFocus = z.infer<typeof EditorFocus>;

export interface EditorPresence {
  user: UserRef;
  focus: EditorFocus | null;
}

/** quiz:join → Ack<QuizJoinResult>: opens the quiz in the editor and joins its room. */
export const QuizJoinPayload = z.object({ quizId: QuizRef, clientId: ClientId });
export type QuizJoinPayload = z.infer<typeof QuizJoinPayload>;

export interface QuizJoinResult {
  quiz: QuizDetail;
  /** Last batch the server applied for this client (0 if none); later ones need resending. */
  lastBatchId: number;
  presence: EditorPresence[];
}

/** quiz:ops → Ack<QuizOpsResult>; the effect arrives as a `quiz:ops` event for everyone. */
export const QuizOpsPayload = z.object({
  quizId: QuizRef,
  clientId: ClientId,
  batchId: z.int().min(1),
  ops: z.array(QuizOp).min(1).max(MAX_OPS_PER_BATCH),
});
export type QuizOpsPayload = z.infer<typeof QuizOpsPayload>;

export interface QuizOpsResult {
  version: number;
  /** The batch had been applied before (it was sent again after a reconnect). */
  duplicate: boolean;
}

/** quiz:focus (no acknowledgement) */
export const QuizFocusPayload = z.object({ quizId: QuizRef, focus: EditorFocus.nullable() });
export type QuizFocusPayload = z.infer<typeof QuizFocusPayload>;

/** quiz:leave (no acknowledgement) */
export const QuizLeavePayload = z.object({ quizId: QuizRef });
export type QuizLeavePayload = z.infer<typeof QuizLeavePayload>;

export interface QuizOpsEvent extends AppliedBatch {
  quizId: string;
  /** User ID of the author. */
  by: string;
}

export interface QuizPresenceEvent {
  quizId: string;
  members: EditorPresence[];
}

export interface QuizCollaboratorsEvent {
  quizId: string;
  collaborators: UserRef[];
}

/** The editor has to close: the quiz was deleted or the user is no longer a co-author. */
export interface QuizClosedEvent {
  quizId: string;
  reason: 'deleted' | 'revoked';
}

export interface ServerToClientEvents {
  'quiz:ops': (event: QuizOpsEvent) => void;
  'quiz:presence': (event: QuizPresenceEvent) => void;
  'quiz:collaborators': (event: QuizCollaboratorsEvent) => void;
  'quiz:closed': (event: QuizClosedEvent) => void;
}

export interface ClientToServerEvents {
  'quiz:join': (payload: QuizJoinPayload, ack: (result: Ack<QuizJoinResult>) => void) => void;
  'quiz:ops': (payload: QuizOpsPayload, ack: (result: Ack<QuizOpsResult>) => void) => void;
  'quiz:focus': (payload: QuizFocusPayload) => void;
  'quiz:leave': (payload: QuizLeavePayload) => void;
}
