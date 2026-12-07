import { LoginCard } from '../components/LoginCard';
import { Logo } from '../components/Logo';
import { de } from '../i18n/de';
import styles from './Gate.module.css';

export function LoginGate({ returnTo }: { returnTo: string }) {
  return (
    <main className={styles.gate}>
      <div className={styles.box}>
        <Logo className={styles.logo} />
        <p className={styles.tagline}>{de.login.tagline}</p>
        <LoginCard returnTo={returnTo} />
      </div>
    </main>
  );
}
