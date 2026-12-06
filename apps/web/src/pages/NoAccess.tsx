import { discordLoginUrl } from '../api/auth';
import { buttonClass } from '../components/Button';
import { Card } from '../components/Card';
import { Logo } from '../components/Logo';
import { de } from '../i18n/de';
import styles from './Gate.module.css';

export function NoAccess() {
  return (
    <main className={styles.gate}>
      <div className={styles.box}>
        <Logo className={styles.logo} />
        <Card title={de.noAccess.title}>
          <p className={styles.lead}>{de.noAccess.text}</p>
          <a className={buttonClass('discord', { block: true })} href={discordLoginUrl('/')}>
            {de.noAccess.retry}
          </a>
          <p className={styles.hint}>{de.noAccess.hint}</p>
        </Card>
      </div>
    </main>
  );
}
