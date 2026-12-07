import {
  CollaboratorsResponse,
  CreateQuizBody,
  CreateQuizResponse,
  docMediaIds,
  QuizListResponse,
  QuizMediaResponse,
  RevealPreviewQuery,
  RevealPreviewResponse,
  UserListResponse,
} from '@quizzer/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireUser } from '../auth/plugin';
import { HttpError } from '../http/httpError';
import type { MediaService } from '../media/service';
import type { CollaboratorResult, QuizError, QuizService } from '../quizzes/service';
import type { QuizEditorHub } from '../realtime/quizEditor';

export interface QuizRoutesOptions {
  quizzes: QuizService;
  editor: QuizEditorHub;
  media: MediaService;
}

const QuizParams = z.object({ id: z.uuid() });
const QuizMediaParams = z.object({ id: z.uuid(), mediaId: z.uuid() });
const CollaboratorParams = z.object({ id: z.uuid(), userId: z.uuid() });

function quizError(code: QuizError, forbidden = 'Only the owner may do this'): HttpError {
  return code === 'NOT_FOUND'
    ? new HttpError(404, 'NOT_FOUND', 'Quiz not found')
    : new HttpError(403, 'FORBIDDEN', forbidden);
}

function collaborators(result: CollaboratorResult) {
  if (result.ok) return { collaborators: result.collaborators };
  switch (result.code) {
    case 'IS_OWNER':
      throw new HttpError(400, 'IS_OWNER', 'The owner is an author already');
    case 'USER_NOT_FOUND':
      throw new HttpError(404, 'USER_NOT_FOUND', 'User not found');
    default:
      throw quizError(result.code);
  }
}

export const quizRoutes: FastifyPluginAsyncZod<QuizRoutesOptions> = async (
  app,
  { quizzes, editor, media },
) => {
  app.get('/quizzes', { schema: { response: { 200: QuizListResponse } } }, async (request) => ({
    quizzes: await quizzes.list(requireUser(request).id),
  }));

  app.post(
    '/quizzes',
    {
      schema: { body: CreateQuizBody, response: { 201: CreateQuizResponse } },
      // A whole document (an import) is larger than other requests.
      bodyLimit: 4 * 1024 * 1024,
    },
    async (request, reply) => {
      const { title, doc } = request.body;
      const result = await quizzes.create(requireUser(request).id, title, doc);
      if (!result.ok) {
        throw new HttpError(400, 'INVALID_MEDIA', 'The quiz uses files that are not yours');
      }
      return reply.code(201).send({ quiz: result.quiz });
    },
  );

  app.delete('/quizzes/:id', { schema: { params: QuizParams } }, async (request, reply) => {
    const result = await quizzes.remove(request.params.id, requireUser(request).id);
    if (!result.ok) throw quizError(result.code);
    await editor.quizDeleted(request.params.id);
    return reply.code(204).send();
  });

  /** The files the quiz uses, with signed URLs (authors only; the editor polls while processing). */
  app.get(
    '/quizzes/:id/media',
    { schema: { params: QuizParams, response: { 200: QuizMediaResponse } } },
    async (request) => {
      const quiz = await quizzes.docForAuthor(request.params.id, requireUser(request).id);
      if (!quiz.ok) throw quizError(quiz.code, 'Only authors may do this');
      return { media: await media.list(docMediaIds(quiz.doc)) };
    },
  );

  /** The obscured stages of one of the quiz's images, to preview a reveal (authors only). */
  app.get(
    '/quizzes/:id/media/:mediaId/reveal',
    {
      schema: {
        params: QuizMediaParams,
        querystring: RevealPreviewQuery,
        response: { 200: RevealPreviewResponse },
      },
    },
    async (request) => {
      const { id, mediaId } = request.params;
      const quiz = await quizzes.docForAuthor(id, requireUser(request).id);
      if (!quiz.ok) throw quizError(quiz.code, 'Only authors may do this');
      const stages = docMediaIds(quiz.doc).has(mediaId)
        ? await media.revealPreview(mediaId, request.query.mode, request.query.steps)
        : null;
      if (!stages) throw new HttpError(404, 'NOT_FOUND', 'No image of this quiz');
      return { stages };
    },
  );

  app.put(
    '/quizzes/:id/collaborators/:userId',
    { schema: { params: CollaboratorParams, response: { 200: CollaboratorsResponse } } },
    async (request) => {
      const { id, userId } = request.params;
      const body = collaborators(
        await quizzes.addCollaborator(id, requireUser(request).id, userId),
      );
      editor.collaboratorsChanged(id, body.collaborators);
      return body;
    },
  );

  app.delete(
    '/quizzes/:id/collaborators/:userId',
    { schema: { params: CollaboratorParams, response: { 200: CollaboratorsResponse } } },
    async (request) => {
      const { id, userId } = request.params;
      const body = collaborators(
        await quizzes.removeCollaborator(id, requireUser(request).id, userId),
      );
      await editor.accessRevoked(id, userId);
      editor.collaboratorsChanged(id, body.collaborators);
      return body;
    },
  );

  app.get('/users', { schema: { response: { 200: UserListResponse } } }, async (request) => {
    requireUser(request);
    return { users: await quizzes.users() };
  });
};
