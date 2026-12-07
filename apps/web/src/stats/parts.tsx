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
