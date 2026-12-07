import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { leaderboardQuery, recentEveningsQuery } from '../api/stats';
import { Avatar } from '../components/Avatar';
import { Card } from '../components/Card';
import { RankBadge } from '../components/RankBadge';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './DashboardCards.module.css';
import { EveningLink } from './EveningLink';

const t = de.dashboard;
const TOP = 5;

/** The top of the all-time leaderboard, with a way to the whole thing. */
export function LeaderboardCard({ you }: { you: string }) {
  const board = useQuery(leaderboardQuery());
  const top = board.data?.players.slice(0, TOP) ?? [];

  return (
    <Card title={t.leaderboard}>
      {board.isPending ? (
        <p className={styles.muted} aria-busy="true" />
      ) : board.isError ? (
        <p className={styles.error}>{de.stats.loadFailed}</p>
      ) : top.length === 0 ? (
        <p className={styles.muted}>{t.leaderboardEmpty}</p>
      ) : (
        <>
          <ol className={styles.top}>
            {top.map((entry) => (
              <li
                key={entry.user.id}
                className={cx(styles.row, entry.user.id === you && styles.you)}
              >
                <RankBadge rank={entry.rank} size={26} />
                <Avatar src={entry.user.avatarUrl} name={entry.user.displayName} size={28} />
                <span className={styles.name}>{entry.user.displayName}</span>
                <span className={styles.wins}>{de.stats.wins(entry.wins)}</span>
              </li>
            ))}
          </ol>
          <Link to="/leaderboard" className={styles.more}>
            {t.leaderboardAll} →
          </Link>
        </>
      )}
    </Card>
  );
}

/** The last recorded evenings, each a way to its report. */
export function RecentEveningsCard() {
  const evenings = useQuery(recentEveningsQuery);

  return (
    <Card title={t.history}>
      {evenings.isPending ? (
        <p className={styles.muted} aria-busy="true" />
      ) : evenings.isError ? (
        <p className={styles.error}>{de.stats.loadFailed}</p>
      ) : evenings.data.length === 0 ? (
        <p className={styles.muted}>{t.historyEmpty}</p>
      ) : (
        <>
          <ul className={styles.evenings}>
            {evenings.data.map((entry) => (
              <li key={entry.id}>
                <EveningLink entry={entry} compact />
              </li>
            ))}
          </ul>
          <Link to="/history" className={styles.more}>
            {t.historyAll} →
          </Link>
        </>
      )}
    </Card>
  );
}
