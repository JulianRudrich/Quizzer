import { LoginCard } from '../components/LoginCard';
import { Logo } from '../components/Logo';
import styles from './Gate.module.css';

export function LoginGate({ returnTo }: { returnTo: string }) {
  return (
    <main className={styles.gate}>
      <div className={styles.box}>
        <Logo className={styles.logo} />
        <LoginCard returnTo={returnTo} />
      </div>
    </main>
  );
}
