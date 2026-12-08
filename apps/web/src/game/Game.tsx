import type { UserDto } from '@quizzer/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type MouseEvent, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { meQuery } from '../api/auth';
import { buttonClass } from '../components/Button';
import { Logo } from '../components/Logo';
import { useAppName } from '../hooks/useAppName';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { MediaPool } from '../media/pool';
import { connectSocket, getSocket } from '../realtime/socket';
import { GameContext, useGame, useGameState, useView } from './context';
import { roundName } from './format';
import styles from './Game.module.css';
import { Presentation } from './Presentation';
import { GameSession } from './session';
import { SoundControl } from './SoundControl';
import { useGameSounds, useMediaUnlock } from './sounds';
import { ProblemView, Stage } from './Stage';

/**
 * A live game, joined by its code; remounted (`key`) for another code. `presenting` shows it
 * as a big screen for a stream: joined as a spectator, so it never shows an answer early.
 */
export function Game({
  code,
  user,
  presenting = false,
}: {
  code: string;
  user: UserDto;
  presenting?: boolean;
}) {
  const [session] = useState(
    () => new GameSession(getSocket(), code, presenting ? { as: 'spectator' } : {}),
  );
  const [pool] = useState(() => {
    // Clips play on the server's clock.
    const created = new MediaPool(() => session.clock.serverNow());
    // A presentation stays silent until it is started with sound.
    created.setSilent(presenting);
    return created;
  });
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
  const context = useMemo(
    () => ({ session, user, pool, presenting }),
    [session, user, pool, presenting],
  );

  return (
    <GameContext value={context}>{presenting ? <Presentation /> : <GameScreen />}</GameContext>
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
        {/* The code to read out; a click copies the link to post. */}
        <button
          type="button"
          className={styles.code}
          title={de.game.copyLink}
          aria-label={`${de.game.copyLink} (${de.game.code} ${session.code})`}
          onClick={copyLink}
        >
          <span className={styles.codeLabel}>{copied ? de.game.copiedShort : de.game.code}</span>
          <strong>{session.code}</strong>
          <svg className={styles.copy} viewBox="0 0 24 24" aria-hidden="true">
            {copied ? (
              <path d="m5 12.5 4.5 4.5L19 7.5" />
            ) : (
              <>
                <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
                <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
              </>
            )}
          </svg>
        </button>
        <span className="visually-hidden" role="status">
          {copied ? de.game.copied : ''}
        </span>
        {role === 'host' && <PresentLink code={session.code} />}
        <SoundControl />
        {role && <span className={styles.role}>{de.game.roles[role]}</span>}
      </div>
    </header>
  );
}

/** The name of the presentation's window: opening it again brings that window forward. */
const PRESENT_WINDOW = 'dinopardy-present';

/**
 * For hosts: the presentation in a window of its own, to share in the Discord stream (a new
 * tab where the browser refuses the window).
 */
function PresentLink({ code }: { code: string }) {
  const href = `/play/${code}/present`;
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    const presentation = window.open('', PRESENT_WINDOW, 'popup,width=1280,height=720');
    if (!presentation) return;
    event.preventDefault();
    // A window that shows the presentation already is not loaded again (it would ask for
    // the sound again); a new one is still blank.
    let showing = false;
    try {
      showing = presentation.location.pathname === href;
    } catch {
      // Another page was opened in it meanwhile.
    }
    if (!showing) presentation.location.href = href;
    presentation.focus();
  };
  return (
    <a
      href={href}
      target={PRESENT_WINDOW}
      className={cx(buttonClass('ghost', { size: 'sm' }), styles.present)}
      title={de.game.present.openTitle}
      onClick={open}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="4.5" width="18" height="12" rx="2" />
        <path d="M8.5 20h7M12 16.5V20M10.2 8.4v4.2l3.6-2.1z" />
      </svg>
      <span className={styles.presentLabel}>{de.game.present.open}</span>
    </a>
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
