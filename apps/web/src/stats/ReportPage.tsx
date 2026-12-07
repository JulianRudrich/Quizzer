import type {
  HistoryAttempt,
  HistoryCategory,
  HistoryClip,
  HistoryGame,
  HistoryQuestion,
  HistoryRound,
  HistorySide,
  UserDto,
} from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import type { CSSProperties } from 'react';
import { useParams } from 'react-router';
import { ApiError } from '../api/client';
import { historyGameQuery } from '../api/stats';
import { AppHeader } from '../components/AppHeader';
import { Avatar } from '../components/Avatar';
import { RankBadge } from '../components/RankBadge';
import { ZoomableImage } from '../components/ZoomableImage';
import { formatDelta, formatPoints } from '../game/format';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { formatLongDate, formatTime, minutesBetween } from '../lib/dates';
import { RequireUser } from '../pages/RequireUser';
import { TrophyIcon } from './icons';
import { BackLink, LoadFailed } from './parts';
import styles from './Report.module.css';
import statsStyles from './Stats.module.css';

const t = de.stats.report;

/** `/history/:gameId`: one evening with the final standings and every played question. */
export function ReportPage() {
  return <RequireUser>{(user) => <Report user={user} />}</RequireUser>;
}

function Report({ user }: { user: UserDto }) {
  const { gameId = '' } = useParams();
  const game = useQuery(historyGameQuery(gameId));
  const missing = game.error instanceof ApiError && game.error.status === 404;

  return (
    <div className={statsStyles.page}>
      <AppHeader user={user} />
      <main className={statsStyles.main}>
        <BackLink to="/history">{t.back}</BackLink>
        {game.isPending ? (
          <div className={statsStyles.loading} aria-busy="true" />
        ) : missing ? (
          <p className={statsStyles.empty}>{t.notFound}</p>
        ) : game.isError ? (
          <LoadFailed onRetry={() => void game.refetch()} />
        ) : (
          <Evening game={game.data} />
        )}
      </main>
    </div>
  );
}

const roundLabel = (round: HistoryRound, index: number) => round.name?.trim() || t.round(index + 1);

function Evening({ game }: { game: HistoryGame }) {
  const minutes = game.startedAt ? minutesBetween(game.startedAt, game.endedAt) : null;
  return (
    <>
      <header className={styles.intro}>
        <p className={styles.date}>
          {formatLongDate(game.endedAt)}
          {game.startedAt && (
            <span className={styles.time}>
              {' · '}
              {formatTime(game.startedAt)}–{formatTime(game.endedAt)}
            </span>
          )}
        </p>
        <h1 className={statsStyles.title}>{game.quizTitle}</h1>
        <p className={styles.facts}>
          <span className={styles.fact}>
            <Avatar src={game.host.avatarUrl} name={game.host.displayName} size={24} />
            {t.hostedBy} {game.host.displayName}
          </span>
          <span className={styles.fact}>{de.stats.history.players(game.players)}</span>
          <span className={styles.fact}>{de.stats.mode[game.mode]}</span>
          {minutes !== null && minutes > 0 && (
            <span className={styles.fact}>{t.minutes(minutes)}</span>
          )}
        </p>
      </header>
      <Standings game={game} />
      {game.rounds.map((round, index) => (
        <RoundReport key={index} round={round} index={index} />
      ))}
      {game.adjustments.length > 0 && (
        <section className={styles.adjustments} aria-labelledby="adjustments-title">
          <h2 className={styles.sectionTitle} id="adjustments-title">
            {t.adjustments}
          </h2>
          <ul className={styles.chips}>
            {game.adjustments.map((adjustment, index) => (
              <li
                key={index}
                className={styles.chip}
                style={{ '--accent': adjustment.color } as CSSProperties}
              >
                {adjustment.contestant}{' '}
                <span className={styles.delta}>{formatDelta(adjustment.delta)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Standings({ game }: { game: HistoryGame }) {
  const winners = game.standings.filter((standing) => standing.winner);
  return (
    <section className={styles.standings} aria-labelledby="standings-title">
      <div className={styles.winnerBox}>
        <TrophyIcon className={styles.cup} size={54} />
        <p className={styles.kicker}>
          {winners.length > 1 ? t.tie : winners.length === 1 ? t.winner : t.noWinner}
        </p>
        {winners.length > 0 && (
          <p className={styles.winnerNames}>{winners.map((w) => w.name).join(' & ')}</p>
        )}
      </div>
      <div className={styles.rankingBox}>
        <h2 className={styles.sectionTitle} id="standings-title">
          {t.standings}
        </h2>
        <ol className={styles.ranking}>
          {game.standings.map((standing, index) => (
            <li
              key={index}
              className={cx(standing.winner && styles.top)}
              style={{ '--accent': standing.color } as CSSProperties}
            >
              <RankBadge rank={standing.rank} />
              <span className={styles.name}>
                {standing.name}
                {standing.members.length > 0 && (
                  <span className={styles.members}>{standing.members.join(', ')}</span>
                )}
              </span>
              <span className={styles.score}>{formatPoints(standing.score)}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function RoundReport({ round, index }: { round: HistoryRound; index: number }) {
  const label = roundLabel(round, index);
  if (!round.categories) {
    return <p className={styles.unplayedRound}>{t.roundNotPlayed(label)}</p>;
  }
  const categories = round.categories;
  return (
    <section className={styles.round} aria-labelledby={`round-${index}`}>
      <h2 className={styles.roundTitle} id={`round-${index}`}>
        {label}
      </h2>
      <Board categories={categories} roundIndex={index} label={t.board(label)} />
      <div className={styles.categories}>
        {categories.map((category, c) => (
          <CategoryReport
            key={c}
            category={category}
            index={c}
            anchor={(row) => anchorOf(index, c, row)}
          />
        ))}
      </div>
    </section>
  );
}

const anchorOf = (round: number, category: number, row: number) => `f-${round}-${category}-${row}`;

const categoryName = (category: HistoryCategory, index: number) =>
  category.name.trim() || de.editor.board.categoryFallback(index + 1);

type Outcome = 'right' | 'wrong' | 'unplayed';

function outcomeOf(question: HistoryQuestion): Outcome {
  if (!question.played) return 'unplayed';
  return question.attempts.some((attempt) => attempt.correct) ? 'right' : 'wrong';
}

/** The round's board at the end: who got what at a glance, each field links to its question. */
function Board({
  categories,
  roundIndex,
  label,
}: {
  categories: HistoryCategory[];
  roundIndex: number;
  label: string;
}) {
  const rows = Math.max(0, ...categories.map((category) => category.questions.length));
  return (
    <div className={styles.boardWrap}>
      <table
        className={styles.board}
        aria-label={label}
        style={{ '--columns': categories.length } as CSSProperties}
      >
        <thead>
          <tr>
            {categories.map((category, c) => (
              <th key={c} scope="col" className={styles.boardCategory}>
                {categoryName(category, c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, row) => (
            <tr key={row}>
              {categories.map((category, c) => {
                const question = category.questions[row];
                if (!question) return <td key={c} />;
                const outcome = outcomeOf(question);
                const content = (
                  <>
                    <span className={styles.tilePoints}>{question.points}</span>
                    <span className={styles.tileMark} aria-hidden="true">
                      {outcome === 'right' ? '✓' : outcome === 'wrong' ? '✗' : ''}
                    </span>
                    <span className="visually-hidden">: {t.tile[outcome]}</span>
                  </>
                );
                return (
                  <td key={c} className={styles.tileCell}>
                    {outcome === 'unplayed' ? (
                      <span className={cx(styles.tile, styles.unplayed)}>{content}</span>
                    ) : (
                      <a
                        href={`#${anchorOf(roundIndex, c, row)}`}
                        className={cx(styles.tile, styles[outcome])}
                      >
                        {content}
                      </a>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CategoryReport({
  category,
  index,
  anchor,
}: {
  category: HistoryCategory;
  index: number;
  anchor: (row: number) => string;
}) {
  const played = category.questions
    .map((question, row) => ({ question, row }))
    .filter(({ question }) => question.played);
  if (played.length === 0) return null;
  return (
    <section className={styles.categoryBlock}>
      <h3 className={styles.categoryTitle}>{categoryName(category, index)}</h3>
      <ol className={styles.questions}>
        {played.map(({ question, row }) => (
          <li key={row} id={anchor(row)} className={styles.question} tabIndex={-1}>
            <QuestionReport question={question} />
          </li>
        ))}
      </ol>
    </section>
  );
}

function QuestionReport({ question }: { question: HistoryQuestion }) {
  return (
    <article className={styles.questionBody}>
      <span className={styles.points}>{question.points}</span>
      <div className={styles.sides}>
        {question.prompt && <SideReport side={question.prompt} kind="prompt" />}
        {question.answer && <SideReport side={question.answer} kind="answer" />}
      </div>
      {question.attempts.length > 0 && (
        <ul className={styles.attempts} aria-label={t.attempts}>
          {question.attempts.map((attempt, index) => (
            <AttemptChip key={index} attempt={attempt} />
          ))}
        </ul>
      )}
    </article>
  );
}

function SideReport({ side, kind }: { side: HistorySide; kind: 'prompt' | 'answer' }) {
  const label = kind === 'prompt' ? t.question : t.answer;
  return (
    <div className={cx(styles.side, kind === 'answer' && styles.answerSide)}>
      <p className={styles.sideLabel}>{label}</p>
      {side.text.trim() ? (
        <p className={styles.sideText}>{side.text}</p>
      ) : (
        !side.image && !side.clip && <p className={styles.noText}>{t.noText}</p>
      )}
      {side.image && (
        <ZoomableImage
          src={side.image.thumbUrl}
          zoomSrc={side.image.url}
          label={kind === 'prompt' ? t.imagePrompt : t.imageAnswer}
          className={styles.thumb}
        />
      )}
      {side.clip && <ClipReport clip={side.clip} />}
    </div>
  );
}

/** Media fragment for the excerpt the question used, e.g. "#t=12.5,30". */
function excerpt(clip: { startMs: number; endMs: number | null }): string {
  const seconds = (ms: number) => String(Math.round(ms / 100) / 10);
  if (clip.startMs === 0 && clip.endMs === null) return '';
  return `#t=${seconds(clip.startMs)}${clip.endMs === null ? '' : `,${seconds(clip.endMs)}`}`;
}

function ClipReport({ clip }: { clip: HistoryClip }) {
  switch (clip.kind) {
    case 'youtube': {
      const start = Math.floor(clip.startMs / 1000);
      const url = `https://www.youtube.com/watch?v=${clip.videoId}${start > 0 ? `&t=${start}s` : ''}`;
      return (
        <a className={styles.youtube} href={url} target="_blank" rel="noreferrer noopener">
          {t.youtube} ↗
        </a>
      );
    }
    case 'audio':
      return (
        <audio className={styles.audio} controls preload="none" src={clip.url + excerpt(clip)} />
      );
    case 'video':
      // Sound-only videos stay sound-only: the picture could give away more than the answer.
      return clip.hideVideo ? (
        <audio className={styles.audio} controls preload="none" src={clip.url + excerpt(clip)} />
      ) : (
        <video
          className={styles.video}
          controls
          preload="none"
          poster={clip.posterUrl ?? undefined}
          src={clip.url + excerpt(clip)}
        />
      );
  }
}

function AttemptChip({ attempt }: { attempt: HistoryAttempt }) {
  const who = attempt.player ? t.forTeam(attempt.player, attempt.contestant) : attempt.contestant;
  return (
    <li
      className={cx(styles.attempt, attempt.correct ? styles.right : styles.wrong)}
      style={{ '--accent': attempt.color } as CSSProperties}
    >
      <span className={styles.attemptMark} aria-hidden="true">
        {attempt.correct ? '✓' : '✗'}
      </span>
      <span className={styles.attemptWho}>{who}</span>
      <span className="visually-hidden">{attempt.correct ? t.right : t.wrong}</span>
      {attempt.kind === 'buzz' && <span className={styles.attemptBuzz}>{t.buzz}</span>}
      <span className={styles.delta}>{formatDelta(attempt.delta)}</span>
    </li>
  );
}
