import type { UserDto } from '@quizzer/shared';
import { AppHeader } from '../components/AppHeader';
import { Card } from '../components/Card';
import { de } from '../i18n/de';
import styles from './Dashboard.module.css';

export function Dashboard({ user }: { user: UserDto }) {
  return (
    <div className={styles.page}>
      <AppHeader user={user} />
      <main className={styles.main}>
        <section className={styles.welcome}>
          <h2 className={styles.greeting}>{de.dashboard.greeting(user.displayName)}</h2>
          <p className={styles.lead}>{de.dashboard.lead}</p>
        </section>
        <div className={styles.grid}>
          <Card title={de.dashboard.myQuizzes}>
            <p className={styles.muted}>{de.dashboard.myQuizzesSoon}</p>
          </Card>
          <Card title={de.dashboard.join}>
            <p className={styles.muted}>{de.dashboard.joinSoon}</p>
          </Card>
          <Card title={de.dashboard.history}>
            <p className={styles.muted}>{de.dashboard.historySoon}</p>
          </Card>
        </div>
      </main>
    </div>
  );
}
