import { QUIZ_LIMITS, type QuizDoc } from '@quizzer/shared';
import { ArmedButton } from '../components/ArmedButton';
import { Button } from '../components/Button';
import { de } from '../i18n/de';
import { addRound } from './actions';
import { useEditor, useOthers } from './context';
import styles from './Editor.module.css';
import { roundLabel } from './labels';
import { OtherDots } from './Others';
import { roundOfFocus } from './presence';

export function RoundBar({
  doc,
  roundIndex,
  onSelect,
}: {
  doc: QuizDoc;
  roundIndex: number;
  onSelect: (roundId: string, index: number) => void;
}) {
  const { session } = useEditor();
  const others = useOthers();
  const round = doc.rounds[roundIndex]!;
  const count = doc.rounds.length;

  const othersIn = (roundId: string) =>
    others
      .filter((entry) => entry.focus && roundOfFocus(doc, entry.focus) === roundId)
      .map((entry) => entry.user);

  const add = () => {
    const op = addRound(doc);
    if (session.edit(op, { immediate: true })) onSelect(op.round.id, op.index);
  };
  const move = (toIndex: number) => {
    if (session.edit({ type: 'moveRound', roundId: round.id, toIndex }, { immediate: true })) {
      onSelect(round.id, toIndex);
    }
  };

  return (
    <div className={styles.roundBar}>
      <div className={styles.roundTabs} role="group" aria-label={de.editor.rounds.label}>
        {doc.rounds.map((item, index) => (
          <button
            key={item.id}
            type="button"
            className={styles.roundTab}
            aria-pressed={index === roundIndex}
            onClick={() => onSelect(item.id, index)}
          >
            {roundLabel(item, index)}
            <OtherDots users={othersIn(item.id)} />
          </button>
        ))}
        <Button variant="ghost" size="sm" disabled={count >= QUIZ_LIMITS.rounds} onClick={add}>
          {de.editor.rounds.add}
        </Button>
      </div>
      <div className={styles.roundTools}>
        <input
          className={styles.roundName}
          value={round.name}
          maxLength={QUIZ_LIMITS.name}
          placeholder={de.editor.rounds.fallback(roundIndex + 1)}
          aria-label={de.editor.rounds.name}
          onFocus={() => session.focus({ kind: 'round', id: round.id })}
          onChange={(event) =>
            session.edit({ type: 'renameRound', roundId: round.id, name: event.target.value })
          }
        />
        <Button
          variant="ghost"
          size="sm"
          title={de.editor.rounds.moveLeft}
          aria-label={de.editor.rounds.moveLeft}
          disabled={roundIndex === 0}
          onClick={() => move(roundIndex - 1)}
        >
          ◀
        </Button>
        <Button
          variant="ghost"
          size="sm"
          title={de.editor.rounds.moveRight}
          aria-label={de.editor.rounds.moveRight}
          disabled={roundIndex === count - 1}
          onClick={() => move(roundIndex + 1)}
        >
          ▶
        </Button>
        <ArmedButton
          size="sm"
          title={de.editor.rounds.remove}
          aria-label={de.editor.rounds.remove}
          disabled={count <= 1}
          onConfirm={() =>
            session.edit({ type: 'removeRound', roundId: round.id }, { immediate: true })
          }
        >
          ✕
        </ArmedButton>
      </div>
    </div>
  );
}
