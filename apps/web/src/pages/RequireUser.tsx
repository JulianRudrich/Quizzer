import type { UserDto } from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { meQuery } from '../api/auth';
import styles from './Gate.module.css';
import { LoginGate } from './LoginGate';

/** Shows its content to a logged-in user, otherwise the login, which comes back here. */
export function RequireUser({ children }: { children: (user: UserDto) => ReactNode }) {
  const { data: me, isPending } = useQuery(meQuery);
  const { pathname } = useLocation();
  if (isPending) return <main className={styles.gate} aria-busy="true" />;
  // A failed /api/me (server down) also lands on the login gate, which shows the server status.
  if (!me) return <LoginGate returnTo={pathname} />;
  return children(me);
}
