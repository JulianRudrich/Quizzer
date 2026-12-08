import type { QuizClip } from '@quizzer/shared';
import { useId, useState } from 'react';
import { de } from '../../i18n/de';
import { formatClipTime, parseClipTime } from '../clipTime';
import styles from './MediaSlots.module.css';

const t = de.editor.media;

/** Start or end of a clip; keeps what is typed until it is a valid position. */
export function TimeField({
  label,
  valueMs,
  placeholder,
  check,
  onCommit,
  onTake,
  takeLabel,
}: {
  label: string;
  valueMs: number | undefined;
  placeholder: string;
  /** A problem with this value, or null. */
  check: (ms: number | undefined) => string | null;
  onCommit: (ms: number | undefined) => void;
  onTake: (() => void) | null;
  takeLabel: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (valueMs === undefined ? '' : formatClipTime(valueMs));
  const parsed = text.trim() === '' ? undefined : parseClipTime(text);
  const problem = parsed === null ? t.timeHint : check(parsed);
  return (
    <div className={styles.time}>
      <label htmlFor={id} className={styles.timeLabel}>
        {label}
      </label>
      <div className={styles.timeRow}>
        <input
          id={id}
          className={styles.timeInput}
          value={text}
          placeholder={placeholder}
          inputMode="decimal"
          aria-invalid={draft !== null && problem !== null}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            const ms = next.trim() === '' ? undefined : parseClipTime(next);
            if (ms !== null && check(ms) === null) onCommit(ms);
          }}
          onBlur={() => setDraft(null)}
        />
        {onTake && (
          <button
            type="button"
            className={styles.take}
            onClick={onTake}
            title={takeLabel}
            aria-label={takeLabel}
          >
            ⌖
          </button>
        )}
      </div>
      {draft !== null && problem && <p className={styles.timeProblem}>{problem}</p>}
    </div>
  );
}

/** The clip with a new range; a start at 0 and an end at the end of the file are left out. */
export function withRange<C extends QuizClip>(
  clip: C,
  startMs: number | undefined,
  endMs: number | undefined,
): C {
  const { startMs: _start, endMs: _end, ...rest } = clip;
  return {
    ...rest,
    ...(startMs !== undefined && startMs > 0 ? { startMs } : {}),
    ...(endMs !== undefined ? { endMs } : {}),
  } as C;
}
