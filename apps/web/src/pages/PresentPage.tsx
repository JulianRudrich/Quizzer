import { JoinCode } from '@quizzer/shared';
import { useParams } from 'react-router';
import { Game } from '../game/Game';
import { NotFound } from './NotFound';
import { RequireUser } from './RequireUser';

/** The presentation of a game, to share in a Discord stream (see game/Presentation). */
export function PresentPage() {
  const parsed = JoinCode.safeParse(useParams().code);
  if (!parsed.success) return <NotFound />;
  const code = parsed.data;
  return (
    <RequireUser>{(user) => <Game key={code} code={code} user={user} presenting />}</RequireUser>
  );
}
