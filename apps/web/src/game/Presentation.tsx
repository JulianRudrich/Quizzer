import { useEffect, useEffectEvent, useId, useState } from 'react';
import { Button } from '../components/Button';
import { DinoMark, Logo } from '../components/Logo';
import { useAppName } from '../hooks/useAppName';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { useGame, useGameState, useView } from './context';
import { roundName } from './format';
import gameStyles from './Game.module.css';
import styles from './Presentation.module.css';
import { ProblemView, Stage } from './Stage';

const t = de.game.present;

/** After this long without the mouse moving, the cursor and the toolbar go. */
export const IDLE_MS = 2500;

/**
 * The game as a big screen to share in a Discord stream: board, question, players and the
 * finale, without any controls. It joins as a spectator, so answers appear only once the host
 * reveals them. A click on the start card lets it play sound (or keeps it silent, when
 * everyone hears the clips in their own browser).
 */
export function Presentation() {
  const { pool } = useGame();
  const status = useGameState((state) => state.status);
  const problem = useGameState((state) => state.problem);
  const connected = useGameState((state) => state.connected);
  const quizTitle = useGameState((state) => state.quizTitle);
  const appName = useAppName();
  const [started, setStarted] = useState(false);
  const [sound, setSound] = useState(false);
  const idle = useIdle(IDLE_MS);
  const fullscreen = useFullscreen();

  useEffect(() => pool.setSilent(!sound), [pool, sound]);

  // F: full screen, M: sound on or off.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (!started || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'f' && fullscreen.supported) fullscreen.toggle();
    else if (key === 'm') setSound((on) => !on);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const closed = status === 'closed' && problem !== null;
  return (
    <div className={styles.present} data-idle={(started && idle) || undefined}>
      <title>
        {quizTitle ? `${t.title}: ${quizTitle} · ${appName}` : `${t.title} · ${appName}`}
      </title>
      <div className={cx(styles.screen, gameStyles.presenting)} inert={!started && !closed}>
        {closed ? (
          <ProblemView problem={problem} />
        ) : status === 'ready' ? (
          <>
            <Header />
            {!connected && (
              <p className={gameStyles.banner} role="status">
                {de.game.offline}
              </p>
            )}
            <Stage />
          </>
        ) : (
          <main className={gameStyles.loading} aria-busy="true">
            {de.game.loading}
          </main>
        )}
      </div>
      {!closed &&
        (started ? (
          <Toolbar sound={sound} onSound={() => setSound((on) => !on)} fullscreen={fullscreen} />
        ) : (
          <StartCard
            onStart={(withSound) => {
              setSound(withSound);
              setStarted(true);
            }}
          />
        ))}
    </div>
  );
}

/** Quiz and round, and while the game runs how to join it (for those who come late). */
function Header() {
  const { session } = useGame();
  const view = useView();
  const quizTitle = useGameState((state) => state.quizTitle);
  return (
    <header className={styles.header}>
      <Logo className={styles.logo} />
      <div className={styles.titles}>
        <span className={styles.quizTitle}>{quizTitle}</span>
        {view.status === 'running' && (
          <span className={gameStyles.roundTag}>{roundName(view.roundName, view.roundIndex)}</span>
        )}
      </div>
      {view.status === 'running' && (
        <p className={styles.join}>
          <span className={styles.joinLabel}>{t.join}</span>
          <span className={styles.address}>
            {window.location.host}/play/<strong>{session.code}</strong>
          </span>
        </p>
      )}
    </header>
  );
}

/** Before it starts: what the presentation is for, and whether it plays sound. */
function StartCard({ onStart }: { onStart: (withSound: boolean) => void }) {
  const quizTitle = useGameState((state) => state.quizTitle);
  const titleId = useId();
  return (
    <div className={styles.start}>
      <section className={styles.card} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <DinoMark className={styles.mark} />
        <p className={styles.kicker}>{t.title}</p>
        <h2 className={styles.cardTitle} id={titleId}>
          {quizTitle || t.title}
        </h2>
        <p className={styles.intro}>{t.intro}</p>
        <div className={styles.choices}>
          <Button onClick={() => onStart(true)}>
            <SpeakerIcon on />
            {t.withSound}
          </Button>
          <Button variant="ghost" onClick={() => onStart(false)}>
            <SpeakerIcon on={false} />
            {t.withoutSound}
          </Button>
        </div>
        <p className={styles.note}>{t.soundNote}</p>
        <p className={styles.keys}>
          <span className="visually-hidden">{t.keys}: </span>
          <kbd>F</kbd> {t.keyFullscreen}
          <span aria-hidden="true"> · </span>
          <kbd>M</kbd> {t.keySound}
        </p>
      </section>
    </div>
  );
}

interface Fullscreen {
  supported: boolean;
  active: boolean;
  toggle: () => void;
}

/** Sound and full screen; shows while the mouse moves, then fades out with the cursor. */
function Toolbar({
  sound,
  onSound,
  fullscreen,
}: {
  sound: boolean;
  onSound: () => void;
  fullscreen: Fullscreen;
}) {
  return (
    <div className={styles.toolbar} role="toolbar" aria-label={t.toolbar}>
      <button
        type="button"
        className={styles.tool}
        aria-pressed={sound}
        title={`${t.keySound} (M)`}
        onClick={onSound}
      >
        <SpeakerIcon on={sound} />
        {t.sound}
      </button>
      {fullscreen.supported && (
        <button
          type="button"
          className={styles.tool}
          aria-pressed={fullscreen.active}
          title={`${t.keyFullscreen} (F)`}
          onClick={fullscreen.toggle}
        >
          <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
            {fullscreen.active ? (
              <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
            ) : (
              <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            )}
          </svg>
          {t.fullscreen}
        </button>
      )}
    </div>
  );
}

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      <path className={styles.fill} d="M4 9.5h3.2L12 5.2v13.6l-4.8-4.3H4z" />
      {on ? (
        <path d="M15.4 9.2a4 4 0 0 1 0 5.6M18.2 6.6a7.6 7.6 0 0 1 0 10.8" />
      ) : (
        <path d="m16 9.5 5 5m0-5-5 5" />
      )}
    </svg>
  );
}

/** Whether the mouse (or keyboard) has rested for `ms`. */
function useIdle(ms: number): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = setTimeout(() => setIdle(true), ms);
    const wake = () => {
      clearTimeout(timer);
      setIdle(false);
      timer = setTimeout(() => setIdle(true), ms);
    };
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel'] as const;
    for (const type of events) window.addEventListener(type, wake, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const type of events) window.removeEventListener(type, wake);
    };
  }, [ms]);
  return idle;
}

/** The browser's full screen for the whole page (not every browser offers it). */
function useFullscreen(): Fullscreen {
  const [active, setActive] = useState(() => document.fullscreenElement != null);
  useEffect(() => {
    const onChange = () => setActive(document.fullscreenElement != null);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  return {
    // Missing where full screen is not allowed (an iframe without permission, old Safari).
    supported: document.fullscreenEnabled === true,
    active,
    toggle: () => {
      const change =
        document.fullscreenElement != null
          ? document.exitFullscreen()
          : document.documentElement.requestFullscreen();
      // Refused (no click to allow it): nothing changes.
      change.catch(() => undefined);
    },
  };
}
