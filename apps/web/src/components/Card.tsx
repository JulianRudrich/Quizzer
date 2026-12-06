import type { ReactNode } from 'react';
import { cx } from '../lib/cx';
import styles from './Card.module.css';

export function Card({
  title,
  className,
  children,
}: {
  title?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={cx(styles.card, className)}>
      {title !== undefined && <h2 className={styles.title}>{title}</h2>}
      {children}
    </section>
  );
}
