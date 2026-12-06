import { useAppName } from '../hooks/useAppName';
import { cx } from '../lib/cx';
import styles from './Logo.module.css';

export function Logo({ className }: { className?: string }) {
  const appName = useAppName();
  return <h1 className={cx(styles.logo, className)}>{appName}</h1>;
}
