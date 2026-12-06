import { Link } from 'react-router';
import { buttonClass } from '../components/Button';
import { Card } from '../components/Card';
import { Logo } from '../components/Logo';
import { de } from '../i18n/de';
import styles from './Gate.module.css';

export function NotFound() {
  return (
    <main className={styles.gate}>
      <div className={styles.box}>
        <Logo className={styles.logo} />
        <Card title={de.notFound.title}>
          <p className={styles.lead}>{de.notFound.text}</p>
          <Link to="/" className={buttonClass('gold', { block: true })}>
            {de.notFound.back}
          </Link>
        </Card>
      </div>
    </main>
  );
}
