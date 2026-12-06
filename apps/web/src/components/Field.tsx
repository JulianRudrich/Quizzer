import { type ReactNode, type TextareaHTMLAttributes, useId, useState } from 'react';
import { cx } from '../lib/cx';
import styles from './Field.module.css';

function Label({ id, label, hint }: { id: string; label: ReactNode; hint?: ReactNode }) {
  return (
    <span className={styles.labelRow}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      {hint && <span className={styles.hint}>{hint}</span>}
    </span>
  );
}

type TextAreaProps = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  label: ReactNode;
  hint?: ReactNode;
  value: string;
  onValue: (value: string) => void;
};

export function TextArea({ label, hint, value, onValue, className, ...rest }: TextAreaProps) {
  const id = useId();
  return (
    <div className={cx(styles.field, className)}>
      <Label id={id} label={label} hint={hint} />
      <textarea
        id={id}
        className={styles.input}
        value={value}
        onChange={(event) => onValue(event.target.value)}
        {...rest}
      />
    </div>
  );
}

/**
 * Text that may only be committed when valid (e.g. a title that must not be empty): the
 * field keeps the typed text as a draft until it is valid, and drops an invalid draft on blur.
 */
export function DraftInput({
  value,
  onCommit,
  isValid = () => true,
  onFocus,
  className,
  ...rest
}: {
  id?: string;
  value: string;
  onCommit: (value: string) => void;
  isValid?: (value: string) => boolean;
  onFocus?: () => void;
  className?: string;
  maxLength?: number;
  placeholder?: string;
  'aria-label'?: string;
  inputMode?: 'numeric' | 'decimal' | 'text';
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      className={className}
      value={draft ?? value}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        if (isValid(next)) onCommit(next);
      }}
      onFocus={onFocus}
      onBlur={() => setDraft(null)}
      {...rest}
    />
  );
}

/** German notation without grouping: 0,5 and 1000. */
export function formatNumber(value: number): string {
  return value.toLocaleString('de-DE', { useGrouping: false, maximumFractionDigits: 4 });
}

/** Whole or decimal numbers in a range; intermediate input ("", "-") stays a draft. */
export function NumberField({
  label,
  value,
  onValue,
  min,
  max,
  step = 1,
  className,
}: {
  label: ReactNode;
  value: number;
  onValue: (value: number) => void;
  min: number;
  max: number;
  step?: number;
  className?: string;
}) {
  const id = useId();
  const parse = (text: string) => {
    const number = Number(text.replace(',', '.'));
    const onStep = Number.isInteger(step) ? Number.isInteger(number) : true;
    return text.trim() !== '' && Number.isFinite(number) && number >= min && number <= max && onStep
      ? number
      : null;
  };
  return (
    <div className={cx(styles.field, className)}>
      <Label id={id} label={label} />
      <DraftInput
        id={id}
        className={styles.input}
        value={formatNumber(value)}
        inputMode={Number.isInteger(step) ? 'numeric' : 'decimal'}
        isValid={(text) => parse(text) !== null}
        onCommit={(text) => onValue(parse(text)!)}
      />
    </div>
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
}: {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={styles.checkbox}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      {label}
    </label>
  );
}
