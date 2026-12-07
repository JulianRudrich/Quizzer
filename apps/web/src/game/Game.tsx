import type { UserDto } from '@quizzer/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { meQuery } from '../api/auth';
import { Button, buttonClass } from '../components/Button';
import { Card } from '../components/Card';
import { Logo } from '../components/Logo';
import { useAppName } from '../hooks/useAppName';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { MediaPool } from '../media/pool';
import { connectSocket, getSocket } from '../realtime/socket';
import { GameContext, useGame, useGameState, useView } from './context';
import { Finale, Result } from './Finale';
import { roundName } from './format';
import styles from './Game.module.css';
import { GameBoard } from './GameBoard';
import { HostBar } from './HostBar';
import { Lobby } from './Lobby';
import { PlayerRow } from './PlayerRow';
import { QuestionDialog } from './QuestionDialog';
import { type GameProblem, GameSession } from './session';
import { SoundControl } from './SoundControl';
import { useGameSounds, useMediaUnlock } from './sounds';

/** A live game, joined by its code; remounted (`key`) for another code. */
export function Game({ code, user }: { code: string; user: UserDto }) {
  const [session] = useState(() => new GameSession(getSocket(), code));
  // Clips play on the server's clock.
  const [pool] = useState(() => new MediaPool(() => session.clock.serverNow()));
  useEffect(() => {
    connectSocket();
    session.start();
    return () => session.dispose();
  }, [session]);
  useEffect(() => {
    pool.start();
    return () => pool.dispose();
  }, [pool]);
  useMediaUnlock(pool);
  useGameSounds(session, pool);
  const context = useMemo(() => ({ session, user, pool }), [session, user, pool]);

  return (
    <GameContext value={context}>
      <GameScreen />
    </GameContext>
  );
}

function GameScreen() {
  const status = useGameState((state) => state.status);
  const problem = useGameState((state) => state.problem);
  const connected = useGameState((state) => state.connected);
  const quizTitle = useGameState((state) => state.quizTitle);
  const running = useGameState((state) => state.view?.status === 'running');
  // An open question or finale covers the page, header included.
  const covered = useGameState(
    (state) =>
      state.view?.status === 'running' &&
      (state.view.question !== null || state.view.finale !== null),
  );
  const appName = useAppName();
  const queryClient = useQueryClient();

  useEffect(() => {
    // The login has ended: the page shows the login again, which comes back here.
    if (problem === 'UNAUTHENTICATED') {
      void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
    }
  }, [problem, queryClient]);

  return (
    <div className={cx(styles.page, running && status === 'ready' && styles.fit)}>
      {quizTitle && <title>{`${quizTitle} · ${appName}`}</title>}
      {status === 'closed' && problem ? (
        <ProblemView problem={problem} />
      ) : status === 'ready' ? (
        <>
          <GameHeader covered={covered} />
          {!connected && (
            <p className={styles.banner} role="status">
              {de.game.offline}
            </p>
          )}
          <Notice />
          <Stage />
        </>
      ) : (
        <main className={styles.loading} aria-busy="true">
          {de.game.loading}
        </main>
      )}
    </div>
  );
}

function Stage() {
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

function GameHeader({ covered }: { covered: boolean }) {
  const { session } = useGame();
  const view = useView();
  const role = useGameState((state) => state.role);
  const quizTitle = useGameState((state) => state.quizTitle);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copyLink = () => {
    const link = `${window.location.origin}/play/${session.code}`;
    navigator.clipboard.writeText(link).then(
      () => setCopied(true),
      () => setCopied(false),
    );
  };

  return (
    <header className={styles.header} inert={covered}>
      <div className={styles.headerLeft}>
        <Link to="/" className={buttonClass('ghost', { size: 'sm' })}>
          {de.game.back}
        </Link>
        <div className={styles.titles}>
          <span className={styles.quizTitle}>{quizTitle}</span>
          {view.status === 'running' && (
            <span className={styles.roundTag}>{roundName(view.roundName, view.roundIndex)}</span>
          )}
        </div>
      </div>
      <Logo className={styles.logo} />
      <div className={styles.headerRight}>
        <span className={styles.code} aria-label={`${de.game.code} ${session.code}`}>
          {de.game.code} <strong>{session.code}</strong>
        </span>
        <Button variant="ghost" size="sm" onClick={copyLink}>
          {copied ? de.game.copied : de.game.copyLink}
        </Button>
        <SoundControl />
        {role && <span className={styles.role}>{de.game.roles[role]}</span>}
      </div>
    </header>
  );
}

function Notice() {
  const notice = useGameState((state) => state.notice);
  const teams = useGameState((state) => state.view?.mode === 'teams');
  const text =
    notice === 'NOT_ENOUGH_PLAYERS' && teams
      ? de.game.notices.NOT_ENOUGH_TEAMS
      : notice
        ? de.game.notices[notice]
        : '';
  return (
    <p className={styles.notice} role="status" hidden={!notice}>
      {text}
    </p>
  );
}

function ProblemView({ problem }: { problem: GameProblem }) {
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
