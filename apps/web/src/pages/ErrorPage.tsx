import { isRouteErrorResponse, useRouteError } from 'react-router';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { de } from '../i18n/de';
import styles from './Gate.module.css';

/** Route error boundary. Deliberately avoids data hooks so it renders even if the API is down. */
export function ErrorPage() {
  const error = useRouteError();
  const detail = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : undefined;

  return (
    <main className={styles.gate}>
      <div className={styles.box}>
        <Card title={de.error.title}>
          {detail && <p className={styles.lead}>{detail}</p>}
          <Button block onClick={() => window.location.reload()}>
            {de.error.reload}
          </Button>
        </Card>
      </div>
    </main>
  );
}
