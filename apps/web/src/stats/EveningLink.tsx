import type { HistoryEntry } from '@quizzer/shared';
import { Link } from 'react-router';
import { de } from '../i18n/de';
import { calendarDay, formatLongDate } from '../lib/dates';
import styles from './EveningLink.module.css';
import { TrophyIcon } from './icons';

const t = de.stats.history;

/** One evening: a calendar sheet, the quiz, who hosted and who won. */
export function EveningLink({
  entry,
  compact = false,
}: {
  entry: HistoryEntry;
  compact?: boolean;
}) {
  const { day, weekday } = calendarDay(entry.endedAt);
  return (
    <Link
      to={`/history/${entry.id}`}
      className={compact ? styles.eveningCompact : styles.evening}
      aria-label={`${entry.quizTitle}, ${formatLongDate(entry.endedAt)}`}
    >
      <span className={styles.sheet} aria-hidden="true">
        <span className={styles.sheetWeekday}>{weekday}</span>
        <span className={styles.sheetDay}>{day}</span>
      </span>
      <span className={styles.eveningMain}>
        <span className={styles.eveningTitle}>{entry.quizTitle}</span>
        <span className={styles.eveningMeta}>
          {t.host(entry.host.displayName)} · {t.players(entry.players)}
          {entry.mode === 'teams' && ` · ${de.stats.mode.teams}`}
        </span>
      </span>
      <span className={styles.winners}>
        <TrophyIcon className={styles.trophy} />
        <span className="visually-hidden">{t.winners}: </span>
        {entry.winners.length > 0 ? entry.winners.join(' & ') : t.noWinner}
      </span>
    </Link>
  );
}
