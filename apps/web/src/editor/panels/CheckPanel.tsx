import { type PlayIssue, type QuizDoc, validateForPlay } from '@quizzer/shared';
import { useMemo } from 'react';
import { de } from '../../i18n/de';
import { cx } from '../../lib/cx';
import { categoryLabel, roundLabel } from '../labels';
import { useQuizMedia } from '../media';
import styles from './Panel.module.css';

const SHOWN = 12;

/** Issues of one question (or of the whole quiz) shown as one line. */
interface IssueLine {
  key: string;
  first: PlayIssue;
  issues: PlayIssue[];
}

function lines(issues: readonly PlayIssue[]): IssueLine[] {
  const byKey = new Map<string, IssueLine>();
  for (const issue of issues) {
    const key = issue.questionId ?? issue.code;
    const line = byKey.get(key);
    if (line) line.issues.push(issue);
    else byKey.set(key, { key, first: issue, issues: [issue] });
  }
  return [...byKey.values()];
}

function where(doc: QuizDoc, issue: PlayIssue): string | null {
  const { roundIndex, categoryIndex, rowIndex } = issue;
  if (roundIndex === undefined || categoryIndex === undefined || rowIndex === undefined)
    return null;
  const round = doc.rounds[roundIndex];
  const category = round?.categories[categoryIndex];
  if (!round || !category) return null;
  return `${roundLabel(round, roundIndex)} · ${categoryLabel(category, categoryIndex)} · ${round.rowPoints[rowIndex]}`;
}

export function CheckPanel({
  doc,
  onShow,
}: {
  doc: QuizDoc;
  onShow: (questionId: string) => void;
}) {
  const media = useQuizMedia();
  const check = useMemo(() => validateForPlay(doc, media.statuses), [doc, media.statuses]);
  const playable = check.errors.length === 0;
  if (media.loading) {
    return (
      <p className={styles.muted} aria-busy="true">
        {de.editor.check.mediaLoading}
      </p>
    );
  }
  return (
    <div>
      <p className={cx(styles.verdict, playable ? styles.ok : styles.bad)}>
        {playable ? de.editor.check.playable : de.editor.check.notPlayable}
      </p>
      <Issues title={de.editor.check.errors} issues={check.errors} doc={doc} onShow={onShow} />
      <Issues title={de.editor.check.warnings} issues={check.warnings} doc={doc} onShow={onShow} />
    </div>
  );
}

function Issues({
  title,
  issues,
  doc,
  onShow,
}: {
  title: string;
  issues: readonly PlayIssue[];
  doc: QuizDoc;
  onShow: (questionId: string) => void;
}) {
  const all = lines(issues);
  if (all.length === 0) return null;
  return (
    <section>
      <h3 className={styles.subheading}>
        {title} ({all.length})
      </h3>
      <ul className={styles.issues}>
        {all.slice(0, SHOWN).map(({ key, first, issues: own }) => {
          const text = own.map((issue) => de.editor.check.issue[issue.code]).join(', ');
          const place = where(doc, first);
          const questionId = first.questionId;
          return (
            <li key={key}>
              {questionId && place ? (
                <button type="button" className={styles.issue} onClick={() => onShow(questionId)}>
                  <span className={styles.where}>{place}</span>
                  {text}
                </button>
              ) : (
                <span className={styles.issue}>{text}</span>
              )}
            </li>
          );
        })}
      </ul>
      {all.length > SHOWN && (
        <p className={styles.muted}>{de.editor.check.more(all.length - SHOWN)}</p>
      )}
    </section>
  );
}
