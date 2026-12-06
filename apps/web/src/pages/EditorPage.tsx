import { useParams } from 'react-router';
import { z } from 'zod';
import { Editor } from '../editor/Editor';
import { NotFound } from './NotFound';
import { RequireUser } from './RequireUser';

const QuizIdParam = z.uuid();

export function EditorPage() {
  const parsed = QuizIdParam.safeParse(useParams().quizId);
  if (!parsed.success) return <NotFound />;
  const quizId = parsed.data;
  return <RequireUser>{(user) => <Editor key={quizId} quizId={quizId} user={user} />}</RequireUser>;
}
