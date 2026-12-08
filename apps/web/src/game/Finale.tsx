import type { Standing } from '@quizzer/engine';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArmedButton } from '../components/ArmedButton';
import { Button, buttonClass } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { useBusy, useGame, useGameState, useView } from './context';
import styles from './Finale.module.css';
import { formatPoints } from './format';
import { memberNames } from './teams';

const CONFETTI_COLORS = [
  '#ffc552',
  '#ffe4a6',
  '#ff6b4f',
  '#8ddc5f',
  '#4fd1c5',
  '#f5efe4',
  '#f39016',
];

/** The same shower every time; drawn once, not on every render. */
const CONFETTI = Array.from({ length: 28 }, (_, index) => ({
  left: `${Math.random() * 100}%`,
  background: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
  animationDelay: `${Math.random() * 1.6}s`,
  animationDuration: `${2.6 + Math.random() * 2}s`,
}));

function Confetti() {
  return (
    <div className={styles.confetti} aria-hidden="true">
      {CONFETTI.map((style, index) => (
        <i key={index} style={style} />
      ))}
    </div>
  );
}

function Cup() {
  return (
    <svg
      className={styles.cup}
      viewBox="0 0 64 64"
      width="84"
      height="84"
      fill="none"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 8h24v14a12 12 0 0 1-24 0z" />
      <path d="M20 12H10c0 10 4 16 12 17" />
      <path d="M44 12h10c0 10-4 16-12 17" />
      <path d="M32 34v10" />
      <path d="M22 56h20" />
      <path d="M26 56l1-12h10l1 12" />
    </svg>
  );
}

/** Who won, and the final ranking; teams with their players. */
function Podium({ standings, titleId }: { standings: Standing[]; titleId: string }) {
  const view = useView();
  const t = de.game.finale;
  const winners = standings.filter((standing) => standing.winner);
  const winnerMembers = winners.flatMap((winner) => memberNames(view, winner.contestantId));
  return (
    <>
      <div className={styles.trophy}>
        <Cup />
      </div>
      <p className={styles.kicker} id={titleId}>
        {winners.length > 1 ? t.tie : winners.length === 1 ? t.winner : t.over}
      </p>
      <p className={styles.names}>
        {winners.length > 0 ? winners.map((winner) => winner.name).join(' & ') : t.noWinner}
      </p>
      {winnerMembers.length > 0 && <p className={styles.members}>{winnerMembers.join(', ')}</p>}
      {standings.length > 0 && (
        <ol className={styles.ranking} aria-label={t.ranking}>
          {standings.map((standing) => (
            <li
              key={standing.contestantId}
              className={cx(standing.winner && styles.top)}
              style={{ '--accent': standing.color } as CSSProperties}
              data-rank={standing.rank}
            >
              <span className={styles.rank}>{standing.rank}.</span>
              <span className={styles.name}>
                {standing.name}
                {view.mode === 'teams' && (
                  <span className={styles.teamMembers}>
                    {memberNames(view, standing.contestantId).join(', ')}
                  </span>
                )}
              </span>
              <span className={styles.score}>{formatPoints(standing.score)}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/** The award ceremony over the board; the host ends the game from here. */
export function Finale() {
  const { session, presenting } = useGame();
  const view = useView();
  const pending = useBusy();
  // Players can put it away for themselves; the host's "back to the board" hides it for all.
  const [dismissed, setDismissed] = useState(false);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => dialog.current?.focus(), []);
  if (!view.finale || dismissed) return null;
  const t = de.game.finale;

  return (
    <div className={styles.backdrop}>
      <section
        ref={dialog}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="finale-title"
        tabIndex={-1}
      >
        <Confetti />
        <Podium standings={view.finale.standings} titleId="finale-title" />
        {/* The presentation shows it until the host goes back to the board or ends. */}
        {!presenting && (
          <div className={styles.actions}>
            {view.role === 'host' ? (
              <>
                <Button
                  variant="ghost"
                  disabled={pending}
                  onClick={() => void session.send({ type: 'hideFinale' })}
                >
                  {t.back}
                </Button>
                <ArmedButton
                  variant="gold"
                  disabled={pending}
                  onConfirm={() => void session.send({ type: 'endGame', record: true })}
                >
                  {t.endAndRecord}
                </ArmedButton>
              </>
            ) : (
              <Button variant="ghost" onClick={() => setDismissed(true)}>
                {t.close}
              </Button>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** An ended game: the final standings, or why there are none. */
export function Result() {
  const { presenting } = useGame();
  const view = useView();
  const gameId = useGameState((state) => state.gameId);
  const result = view.result;
  const t = de.game.result;
  const recorded = result?.status === 'finished' && result.recorded;

  return (
    <main className={styles.result}>
      <section className={styles.card} aria-labelledby="result-title">
        {result?.status === 'finished' ? (
          <>
            <Podium standings={result.standings} titleId="result-title" />
            {!result.recorded && <p className={styles.hint}>{t.notRecorded}</p>}
          </>
        ) : (
          <p className={styles.kicker} id="result-title">
            {t.aborted}
          </p>
        )}
        {!presenting && (
          <div className={styles.actions}>
            <Link to="/" className={buttonClass('gold')}>
              {de.game.toDashboard}
            </Link>
            {recorded && gameId && (
              <Link to={`/history/${gameId}`} className={buttonClass('ghost')}>
                {t.report}
              </Link>
            )}
          </div>
        )}
      </section>
    </main>
  );
}
