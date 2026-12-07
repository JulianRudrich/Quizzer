import type { CSSProperties } from 'react';
import { cx } from '../lib/cx';
import styles from './RankBadge.module.css';

/** A place as a round badge: gold, silver and bronze for the first three. */
export function RankBadge({
  rank,
  size,
  className,
}: {
  rank: number;
  /** In pixels; without it 30, or what the surrounding `--rank-size` says. */
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={cx(styles.badge, className)}
      data-rank={rank}
      style={size === undefined ? undefined : ({ '--rank-size': `${size}px` } as CSSProperties)}
    >
      {rank}
    </span>
  );
}
