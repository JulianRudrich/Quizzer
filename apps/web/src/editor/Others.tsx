import type { UserRef } from '@quizzer/shared';
import type { CSSProperties } from 'react';
import styles from './Editor.module.css';
import { names, presenceColor } from './presence';

/** Small colored dots for the other people working on something. */
export function OtherDots({ users, className }: { users: readonly UserRef[]; className?: string }) {
  if (users.length === 0) return null;
  return (
    <span className={className ?? styles.dots} title={names(users)} aria-label={names(users)}>
      {users.map((user) => (
        <span
          key={user.id}
          className={styles.dot}
          style={{ '--who': presenceColor(user.id) } as CSSProperties}
        >
          {user.displayName.trim().charAt(0).toUpperCase()}
        </span>
      ))}
    </span>
  );
}

/** Outline color for a target someone else works on. */
export function busyStyle(users: readonly UserRef[]): CSSProperties | undefined {
  const first = users[0];
  return first ? ({ '--who': presenceColor(first.id) } as CSSProperties) : undefined;
}
