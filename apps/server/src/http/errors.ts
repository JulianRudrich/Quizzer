import type { ApiErrorBody } from '@quizzer/shared';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from 'fastify-type-provider-zod';

export function sendError(reply: FastifyReply, status: number, code: string, message?: string) {
  const body: ApiErrorBody =
    message === undefined ? { ok: false, code } : { ok: false, code, message };
  return reply.code(status).send(body);
}

/** Maps every thrown error to the uniform `{ ok: false, code, message }` body. */
export function errorHandler(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  if (hasZodFastifySchemaValidationErrors(error)) {
    return sendError(reply, 400, 'INVALID_PAYLOAD', error.message);
  }
  if (isResponseSerializationError(error)) {
    request.log.error({ err: error, issues: error.cause.issues }, 'response does not match schema');
    return sendError(reply, 500, 'INTERNAL', 'Internal server error');
  }
  const status = error.statusCode ?? 500;
  if (status >= 500) {
    request.log.error({ err: error }, 'unhandled error');
    return sendError(reply, 500, 'INTERNAL', 'Internal server error');
  }
  if (status === 429) return sendError(reply, 429, 'RATE_LIMITED', error.message);
  return sendError(reply, status, error.code || 'BAD_REQUEST', error.message);
}
