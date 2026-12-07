import {
  type LeaderboardEntry,
  type LeaderboardResponse,
  type QuizmasterEntry,
  StatsMode,
  StatsPeriod,
  type UserDto,
} from '@quizzer/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { leaderboardQuery } from '../api/stats';
import { AppHeader } from '../components/AppHeader';
import { Avatar } from '../components/Avatar';
import { RankBadge } from '../components/RankBadge';
import { Segmented } from '../components/Segmented';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { RequireUser } from '../pages/RequireUser';
import { BackLink, LoadFailed } from './parts';
import styles from './Stats.module.css';

const t = de.stats.leaderboard;

/** Thousands with a dot and a real minus sign: "4.200", "−50". */
export function formatNumber(value: number): string {
  const digits = Math.abs(value).toLocaleString('de-DE');
  return value < 0 ? `−${digits}` : digits;
}

/** `/leaderboard`: who leads over the recorded evenings, and who hosted the most. */
export function LeaderboardPage() {
  return <RequireUser>{(user) => <Leaderboard user={user} />}</RequireUser>;
}

function Leaderboard({ user }: { user: UserDto }) {
  // The filters live in the URL, so a view can be shared and survives a reload.
  const [params, setParams] = useSearchParams();
  const period = StatsPeriod.catch('all').parse(params.get('period'));
  const mode = StatsMode.catch('all').parse(params.get('mode'));
  const board = useQuery({ ...leaderboardQuery(period, mode), placeholderData: keepPreviousData });

  const choose = (key: 'period' | 'mode', value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === 'all') next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  return (
    <div className={styles.page}>
      <AppHeader user={user} />
      <main className={styles.main}>
        <BackLink to="/">{de.stats.back}</BackLink>
        <h1 className={styles.title}>{t.title}</h1>
        <p className={styles.lead}>{t.lead}</p>
        <div className={styles.filters}>
          <Segmented
            className={styles.filter}
            label={t.period}
            value={period}
            options={StatsPeriod.options.map((value) => ({ value, label: t.periods[value] }))}
            onChange={(value) => choose('period', value)}
          />
          <Segmented
            className={styles.filter}
            label={t.mode}
            value={mode}
            options={StatsMode.options.map((value) => ({ value, label: t.modes[value] }))}
            onChange={(value) => choose('mode', value)}
          />
        </div>
        {board.isPending ? (
          <div className={styles.loading} aria-busy="true" />
        ) : board.isError ? (
          <LoadFailed onRetry={() => void board.refetch()} />
        ) : (
          <div className={cx(styles.results, board.isPlaceholderData && styles.stale)}>
            <Results
              data={board.data}
              you={user.id}
              filtered={period !== 'all' || mode !== 'all'}
              teams={mode !== 'solo'}
            />
          </div>
        )}
      </main>
    </div>
  );
}

function Results({
  data,
  you,
  filtered,
  teams,
}: {
  data: LeaderboardResponse;
  you: string;
  filtered: boolean;
  teams: boolean;
}) {
  if (data.players.length === 0) {
    return <p className={styles.empty}>{filtered ? t.empty : t.emptyAll}</p>;
  }
  const leaders = data.players.filter((entry) => entry.rank === 1);
  return (
    <>
      <Leaders leaders={leaders} />
      <section className={styles.card} aria-label={t.table}>
        <Ranking players={data.players} you={you} />
        {teams && <p className={styles.note}>{t.teamsNote}</p>}
      </section>
      {data.quizmasters.length > 0 && <Quizmasters quizmasters={data.quizmasters} />}
    </>
  );
}

/** The leader (or the leaders, when tied) in the light. */
function Leaders({ leaders }: { leaders: LeaderboardEntry[] }) {
  const [first] = leaders;
  if (!first) return null;
  return (
    <section className={styles.leaders} aria-labelledby="leaders-title">
      <div className={styles.leaderFaces} aria-hidden="true">
        {leaders.slice(0, 4).map((entry) => (
          <Avatar
            key={entry.user.id}
            src={entry.user.avatarUrl}
            name={entry.user.displayName}
            size={64}
          />
        ))}
      </div>
      <div>
        <p className={styles.kicker} id="leaders-title">
          {leaders.length > 1 ? t.leaders : t.leader}
        </p>
        <p className={styles.leaderNames}>
          {leaders.map((entry) => entry.user.displayName).join(' & ')}
        </p>
        <p className={styles.leaderLine}>{t.leaderLine(first.wins, first.games)}</p>
      </div>
    </section>
  );
}

function Ranking({ players, you }: { players: LeaderboardEntry[]; you: string }) {
  const c = t.columns;
  return (
    <table className={styles.table}>
      <thead>
        <tr>
          <th scope="col" className={styles.rankCol}>
            <span className="visually-hidden">{c.rank}</span>
          </th>
          <th scope="col">{c.player}</th>
          <th scope="col" className={cx(styles.num, styles.wins)}>
            {c.wins}
          </th>
          <th scope="col" className={cx(styles.num, styles.optional)}>
            {c.games}
          </th>
          <th scope="col" className={cx(styles.num, styles.optional)}>
            {c.points}
          </th>
          <th scope="col" className={cx(styles.num, styles.optional)}>
            {c.best}
          </th>
        </tr>
      </thead>
      <tbody>
        {players.map((entry) => (
          <tr key={entry.user.id} className={cx(entry.user.id === you && styles.you)}>
            <td className={styles.rankCol}>
              <RankBadge rank={entry.rank} />
            </td>
            <th scope="row" className={styles.playerCell}>
              <span className={styles.player}>
                <Avatar src={entry.user.avatarUrl} name={entry.user.displayName} size={30} />
                <span className={styles.playerText}>
                  <span className={styles.playerName}>{entry.user.displayName}</span>
                  {/* On narrow screens instead of the columns. */}
                  <span className={styles.playerMeta}>
                    <span>{de.stats.evenings(entry.games)}</span>
                    {' · '}
                    <span>{t.pointsShort(formatNumber(entry.points))}</span>
                  </span>
                </span>
              </span>
            </th>
            <td className={cx(styles.num, styles.wins)}>{entry.wins}</td>
            <td className={cx(styles.num, styles.optional)}>{entry.games}</td>
            <td className={cx(styles.num, styles.optional)}>{formatNumber(entry.points)}</td>
            <td className={cx(styles.num, styles.optional)}>{formatNumber(entry.best)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Quizmasters({ quizmasters }: { quizmasters: QuizmasterEntry[] }) {
  return (
    <section className={styles.card} aria-labelledby="quizmasters-title">
      <h2 className={styles.cardTitle} id="quizmasters-title">
        {t.quizmasters}
      </h2>
      <p className={styles.cardLead}>{t.quizmastersLead}</p>
      <ol className={styles.masters}>
        {quizmasters.map((entry) => (
          <li key={entry.user.id} className={styles.master}>
            <RankBadge rank={entry.rank} />
            <Avatar src={entry.user.avatarUrl} name={entry.user.displayName} size={30} />
            <span className={styles.masterText}>
              <span className={styles.playerName}>{entry.user.displayName}</span>
              <span className={styles.hosted}>{t.hosted(entry.hosted)}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
