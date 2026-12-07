import { cx } from '../lib/cx';
import styles from './Segmented.module.css';

/** One choice out of a few, as pills in a groove (like the lobby's solo/teams switch). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  size = 'md',
  disabled = false,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cx(styles.group, size === 'sm' && styles.small, className)}
      role="group"
      aria-label={label}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={styles.segment}
          aria-pressed={option.value === value}
          disabled={disabled}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
