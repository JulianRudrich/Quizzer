import { useQuery } from '@tanstack/react-query';
import { healthQuery } from '../api/health';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './ServerStatus.module.css';

export function ServerStatus() {
  const { status } = useQuery(healthQuery);
  const state = status === 'success' ? 'online' : status === 'error' ? 'offline' : 'checking';
  return (
    <p className={cx(styles.status, styles[state])} role="status">
      <span className={styles.dot} aria-hidden="true" />
      {de.status[state]}
    </p>
  );
}
