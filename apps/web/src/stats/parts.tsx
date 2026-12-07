import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button, buttonClass } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './Stats.module.css';

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className={cx(buttonClass('ghost', { size: 'sm' }), styles.back)}>
      {children}
    </Link>
  );
}

export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className={styles.failed} role="alert">
      <p>{de.stats.loadFailed}</p>
      <Button variant="ghost" size="sm" onClick={onRetry}>
        {de.stats.retry}
      </Button>
    </div>
  );
}

/** One choice out of a few, as pills (like the lobby's solo/teams switch). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className={styles.segmented} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={styles.segment}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
