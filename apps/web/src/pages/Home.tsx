import { useQuery } from '@tanstack/react-query';
import { meQuery } from '../api/auth';
import { LoginGate } from './LoginGate';
import { Dashboard } from './Dashboard';
import styles from './Gate.module.css';

export function Home() {
  const { data: me, isPending } = useQuery(meQuery);
  if (isPending) return <main className={styles.gate} aria-busy="true" />;
  // A failed /api/me (server down) also lands on the login gate, which shows the server status.
  if (!me) return <LoginGate returnTo="/" />;
  return <Dashboard user={me} />;
}
