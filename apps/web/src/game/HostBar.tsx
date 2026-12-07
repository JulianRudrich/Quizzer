import { useId, useState } from 'react';
import { ArmedButton } from '../components/ArmedButton';
import { Button } from '../components/Button';
import { cx } from '../lib/cx';
import { de } from '../i18n/de';
import { useBusy, useGame, useView } from './context';
import { roundName, undoText } from './format';
import styles from './HostBar.module.css';

/** Takes back the last step; its label says which (also in the question dialog). */
export function UndoButton({ className }: { className?: string }) {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  if (view.role !== 'host') return null;
  const t = de.game.host;
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cx(styles.undo, className)}
      disabled={!view.undo || pending}
      title={view.undo ? undefined : t.nothingToUndo}
      onClick={() => void session.undo()}
    >
      <span aria-hidden="true">↶</span> {view.undo ? `${t.undo}: ${undoText(view.undo)}` : t.undo}
    </Button>
  );
}

/** The host's controls below the board: undo, rounds, finale and the end of the game. */
export function HostBar() {
  const { session } = useGame();
  const view = useView();
  const pending = useBusy();
  const [record, setRecord] = useState(true);
  const recordId = useId();
  if (view.role !== 'host') return null;
  const t = de.game.host;
  const questionOpen = view.question !== null;

  return (
    <section className={styles.bar} aria-label={t.label}>
      <UndoButton />

      {view.rounds.length > 1 && (
        <div className={styles.rounds} role="group" aria-label={t.round}>
          {view.rounds.map((round, index) => (
            <Button
              key={index}
              variant={index === view.roundIndex ? 'gold' : 'ghost'}
              size="sm"
              aria-pressed={index === view.roundIndex}
              disabled={questionOpen || pending}
              onClick={() => {
                if (index !== view.roundIndex)
                  void session.send({ type: 'switchRound', roundIndex: index });
              }}
            >
              {roundName(round.name, index)}
            </Button>
          ))}
        </div>
      )}

      <div className={styles.end}>
        <Button
          variant="ghost"
          size="sm"
          disabled={questionOpen || view.finale !== null || pending}
          onClick={() => void session.send({ type: 'showFinale' })}
        >
          <span aria-hidden="true">🏆</span> {t.finale}
        </Button>
        <label className={styles.record} htmlFor={recordId}>
          <input
            id={recordId}
            type="checkbox"
            checked={record}
            onChange={(event) => setRecord(event.target.checked)}
          />
          {t.record}
        </label>
        <ArmedButton
          size="sm"
          disabled={pending}
          onConfirm={() => void session.send({ type: 'endGame', record })}
        >
          {t.end}
        </ArmedButton>
      </div>
    </section>
  );
}
