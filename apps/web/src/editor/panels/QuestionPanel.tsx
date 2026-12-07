import { QUIZ_LIMITS, type QuizDoc, type QuizOp } from '@quizzer/shared';
import { Button } from '../../components/Button';
import { TextArea } from '../../components/Field';
import { de } from '../../i18n/de';
import { locateQuestion } from '../actions';
import { useEditor, useOthersOn } from '../context';
import { categoryLabel, roundLabel } from '../labels';
import { useQuizMedia } from '../media';
import { names } from '../presence';
import { SideMedia } from './MediaSlots';
import styles from './Panel.module.css';

type QuestionPatch = Omit<Extract<QuizOp, { type: 'setQuestion' }>, 'type' | 'questionId'>;

export function QuestionPanel({ doc, questionId }: { doc: QuizDoc; questionId: string | null }) {
  const { session } = useEditor();
  const others = useOthersOn({ kind: 'question', id: questionId ?? '' });
  const { byId: files } = useQuizMedia();
  const location = questionId ? locateQuestion(doc, questionId) : null;
  if (!location) return <p className={styles.muted}>{de.editor.question.none}</p>;

  const { round, roundIndex, categoryIndex, row } = location;
  const category = round.categories[categoryIndex]!;
  const question = category.questions[row]!;
  const set = (patch: QuestionPatch) =>
    session.edit({ type: 'setQuestion', questionId: question.id, ...patch });
  const move = (toRow: number) =>
    session.edit({ type: 'moveQuestion', questionId: question.id, toRow }, { immediate: true });
  const focus = () => session.focus({ kind: 'question', id: question.id });

  return (
    <div>
      <h3 className={styles.heading}>
        {roundLabel(round, roundIndex)} · {categoryLabel(category, categoryIndex)} ·{' '}
        <span className={styles.points}>{round.rowPoints[row]}</span>
      </h3>
      {others.length > 0 && <p className={styles.notice}>{de.editor.editing(names(others))}</p>}
      <TextArea
        label={de.editor.question.prompt}
        value={question.prompt.text}
        maxLength={QUIZ_LIMITS.text}
        onFocus={focus}
        onValue={(text) => set({ prompt: { text } })}
      />
      <SideMedia questionId={question.id} side="prompt" value={question.prompt} files={files} />
      <TextArea
        label={de.editor.question.answer}
        value={question.answer.text}
        maxLength={QUIZ_LIMITS.text}
        onFocus={focus}
        onValue={(text) => set({ answer: { text } })}
      />
      <SideMedia questionId={question.id} side="answer" value={question.answer} files={files} />
      <TextArea
        label={de.editor.question.notes}
        hint={de.editor.question.notesHint}
        value={question.hostNotes ?? ''}
        maxLength={QUIZ_LIMITS.hostNotes}
        onFocus={focus}
        onValue={(hostNotes) => set({ hostNotes })}
      />
      <div className={styles.actions}>
        <Button variant="ghost" size="sm" disabled={row === 0} onClick={() => move(row - 1)}>
          ↑ {de.editor.question.moveUp}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={row === round.rowPoints.length - 1}
          onClick={() => move(row + 1)}
        >
          ↓ {de.editor.question.moveDown}
        </Button>
      </div>
    </div>
  );
}
