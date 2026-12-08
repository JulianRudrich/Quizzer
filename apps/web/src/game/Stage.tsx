import { Link } from 'react-router';
import { Button, buttonClass } from '../components/Button';
import { Card } from '../components/Card';
import { Logo } from '../components/Logo';
import { de } from '../i18n/de';
import { useGame, useView } from './context';
import { Finale, Result } from './Finale';
import styles from './Game.module.css';
import { GameBoard } from './GameBoard';
import { HostBar } from './HostBar';
import { Lobby } from './Lobby';
import { PlayerRow } from './PlayerRow';
import { QuestionDialog } from './QuestionDialog';
import type { GameProblem } from './session';

/** What the game shows now: the lobby, the board with the open question, or the result. */
export function Stage() {
  const view = useView();
  switch (view.status) {
    case 'lobby':
      return <Lobby />;
    case 'running':
      return (
        <main className={styles.running}>
          {/* Behind an open dialog nothing can be reached, like behind a native modal. */}
          <div className={styles.table} inert={view.question !== null || view.finale !== null}>
            <GameBoard />
            {view.role === 'host' && <HostBar />}
            <PlayerRow />
          </div>
          {view.question && <QuestionDialog />}
          {view.finale && !view.question && <Finale />}
        </main>
      );
    default:
      return <Result />;
  }
}

/** Why the game cannot be shown: an unknown code, a full game, removed, logged out. */
export function ProblemView({ problem }: { problem: GameProblem }) {
  const { session } = useGame();
  const canWatch = problem === 'GAME_FULL' || problem === 'FORBIDDEN' || problem === 'KICKED';
  return (
    <main className={styles.problem}>
      <Logo className={styles.problemLogo} />
      <Card>
        <p role="alert" className={styles.problemText}>
          {de.game.problems[problem]}
        </p>
        <div className={styles.problemActions}>
          {canWatch && (
            <Button variant="gold" onClick={() => session.watch()}>
              {de.game.watch}
            </Button>
          )}
          <Link to="/" className={buttonClass('ghost')}>
            {de.game.toDashboard}
          </Link>
        </div>
      </Card>
    </main>
  );
}
