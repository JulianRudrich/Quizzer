import type { HistoryEntry, UserDto } from '@quizzer/shared';
import { useInfiniteQuery } from '@tanstack/react-query';
import { historyQuery } from '../api/stats';
import { AppHeader } from '../components/AppHeader';
import { Button } from '../components/Button';
import { de } from '../i18n/de';
import { formatMonth } from '../lib/dates';
import { RequireUser } from '../pages/RequireUser';
import { EveningLink } from './EveningLink';
import { BackLink, LoadFailed } from './parts';
import styles from './Stats.module.css';

const t = de.stats.history;

/** `/history`: the recorded evenings, newest first, grouped by month. */
export function HistoryPage() {
  return <RequireUser>{(user) => <History user={user} />}</RequireUser>;
}

function History({ user }: { user: UserDto }) {
  const history = useInfiniteQuery(historyQuery);
  const evenings = history.data?.pages.flatMap((page) => page.games) ?? [];

  return (
    <div className={styles.page}>
      <AppHeader user={user} />
      <main className={styles.main}>
        <BackLink to="/">{de.stats.back}</BackLink>
        <h1 className={styles.title}>{t.title}</h1>
        <p className={styles.lead}>{t.lead}</p>
        {history.isPending ? (
          <div className={styles.loading} aria-busy="true" />
        ) : history.isError && evenings.length === 0 ? (
          <LoadFailed onRetry={() => void history.refetch()} />
        ) : evenings.length === 0 ? (
          <p className={styles.empty}>{t.empty}</p>
        ) : (
          <>
            {byMonth(evenings).map(([month, entries]) => (
              <section key={month} className={styles.month} aria-label={month}>
                <h2 className={styles.monthTitle}>{month}</h2>
                <ul className={styles.evenings}>
                  {entries.map((entry) => (
                    <li key={entry.id}>
                      <EveningLink entry={entry} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {history.hasNextPage && (
              <div className={styles.more}>
                <Button
                  variant="ghost"
                  disabled={history.isFetchingNextPage}
                  onClick={() => void history.fetchNextPage()}
                >
                  {t.more}
                </Button>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function byMonth(entries: HistoryEntry[]): [string, HistoryEntry[]][] {
  const months = new Map<string, HistoryEntry[]>();
  for (const entry of entries) {
    const month = formatMonth(entry.endedAt);
    months.set(month, [...(months.get(month) ?? []), entry]);
  }
  return [...months];
}
