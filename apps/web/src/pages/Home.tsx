import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Logo } from '../components/Logo';
import { ServerStatus } from '../components/ServerStatus';
import { de } from '../i18n/de';
import styles from './Gate.module.css';

export function Home() {
  return (
    <main className={styles.gate}>
      <div className={styles.box}>
        <Logo className={styles.logo} />
        <Card title={de.login.title}>
          <p className={styles.lead}>{de.login.lead}</p>
          {/* Becomes a link to /api/auth/discord/login once auth lands (M1). */}
          <Button variant="discord" block disabled title={de.login.comingSoon}>
            {de.login.discord}
          </Button>
          <p className={styles.hint}>{de.login.comingSoon}</p>
          <ServerStatus />
        </Card>
      </div>
    </main>
  );
}
