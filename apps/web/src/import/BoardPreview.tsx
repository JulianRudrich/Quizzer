import type { LegacyImport } from '@quizzer/shared';
import { useMemo } from 'react';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './Import.module.css';

const t = de.import.preview;

export function PictureIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" />
      <path d="m2.5 11.5 3.6-3.7 2.6 2.6 1.7-1.6 3.1 3" />
      <circle cx="10.6" cy="6" r="1.15" />
    </svg>
  );
}

export function NoteIcon() {
  return (
    <svg className={styles.icon} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M6 12.2V3.6l7-1.4v8.4" />
      <ellipse cx="4.3" cy="12.3" rx="1.9" ry="1.5" />
      <ellipse cx="11.3" cy="10.8" rx="1.9" ry="1.5" />
    </svg>
  );
}

/** The imported rounds as small boards: what each field holds, at a glance. */
export function BoardPreview({ plan }: { plan: LegacyImport }) {
  const media = useMemo(() => {
    const byQuestion = new Map<string, { image: boolean; clip: boolean }>();
    for (const { questionId, slot } of plan.placements) {
      const entry = byQuestion.get(questionId) ?? { image: false, clip: false };
      entry[slot] = true;
      byQuestion.set(questionId, entry);
    }
    return byQuestion;
  }, [plan]);

  return (
    <div className={styles.boards}>
      {plan.doc.rounds.map((round) => (
        <div key={round.id} className={styles.boardWrap}>
          <table className={styles.board}>
            <caption className={styles.boardCaption}>
              {t.round(
                round.name,
                `${round.rowPoints[0] ?? 0}–${round.rowPoints[round.rowPoints.length - 1] ?? 0}`,
              )}
            </caption>
            <thead>
              <tr>
                {round.categories.map((category) => (
                  <th key={category.id} scope="col" className={styles.category}>
                    {category.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {round.rowPoints.map((points, row) => (
                <tr key={row}>
                  {round.categories.map((category) => {
                    const question = category.questions[row];
                    if (!question) return <td key={category.id} />;
                    const has = media.get(question.id);
                    const text = question.prompt.text;
                    const filled = text !== '' || has !== undefined;
                    const parts = [
                      text !== '' ? t.cell.question : null,
                      has?.image ? t.cell.image : null,
                      has?.clip ? t.cell.clip : null,
                    ].filter((part) => part !== null);
                    return (
                      <td
                        key={category.id}
                        className={cx(styles.cell, !filled && styles.emptyCell)}
                        title={text || (filled ? t.noText : undefined)}
                      >
                        <span className={styles.points}>{points}</span>
                        <span className={styles.marks}>
                          {has?.image && <PictureIcon />}
                          {has?.clip && <NoteIcon />}
                        </span>
                        <span className="visually-hidden">
                          {parts.length > 0 ? `: ${parts.join(', ')}` : `: ${t.cell.empty}`}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
