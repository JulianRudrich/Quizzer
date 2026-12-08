import { JoinCode, QUIZ_LIMITS, type QuizSummary, type UserDto } from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { openGamesQuery, useOpenLobby } from '../api/games';
import { quizzesQuery, useCreateQuiz } from '../api/quizzes';
import { AppHeader } from '../components/AppHeader';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { LeaderboardCard, RecentEveningsCard } from '../stats/DashboardCards';
import styles from './Dashboard.module.css';

export function Dashboard({ user }: { user: UserDto }) {
  const quizzes = useQuery(quizzesQuery);
  const mine = quizzes.data?.filter((quiz) => quiz.access !== 'none') ?? [];
  const others = quizzes.data?.filter((quiz) => quiz.access === 'none') ?? [];

  const list = (items: QuizSummary[], empty: string, editable: boolean) => {
    if (quizzes.isPending) return <p className={styles.muted} aria-busy="true" />;
    if (quizzes.isError) return <p className={styles.error}>{de.quizzes.loadFailed}</p>;
    if (items.length === 0) return <p className={styles.muted}>{empty}</p>;
    return (
      <ul className={styles.quizzes}>
        {items.map((quiz) => (
          <li key={quiz.id}>
            <QuizItem quiz={quiz} editable={editable} />
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className={styles.page}>
      <AppHeader user={user} />
      <main className={styles.main}>
        <section className={styles.welcome}>
          <h2 className={styles.greeting}>{de.dashboard.greeting(user.displayName)}</h2>
          <p className={styles.lead}>{de.dashboard.lead}</p>
        </section>
        <div className={styles.columns}>
          <Card title={de.quizzes.mine}>
            <CreateQuizForm />
            {list(mine, de.quizzes.empty, true)}
            <p className={styles.importHint}>
              {de.quizzes.importHint}{' '}
              <Link to="/import" className={styles.importLink}>
                {de.quizzes.import} →
              </Link>
            </p>
          </Card>
          <div className={styles.side}>
            <Card title={de.dashboard.join} className={styles.joinCard}>
              <JoinGame />
            </Card>
            <LeaderboardCard you={user.id} />
            <RecentEveningsCard />
            <Card title={de.quizzes.others}>
              {list(others, de.quizzes.othersEmpty, false)}
              <p className={cx(styles.muted, styles.hint)}>{de.quizzes.othersHint}</p>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}

function QuizItem({ quiz, editable }: { quiz: QuizSummary; editable: boolean }) {
  const openLobby = useOpenLobby();
  const navigate = useNavigate();

  const open = () => {
    if (openLobby.isPending) return;
    openLobby.mutate(quiz.id, { onSuccess: (game) => void navigate(`/play/${game.code}`) });
  };

  return (
    <article className={styles.quiz}>
      {editable ? (
        <Link to={`/quizzes/${quiz.id}/edit`} className={styles.quizTitle}>
          {quiz.title}
        </Link>
      ) : (
        <span className={styles.quizTitle}>{quiz.title}</span>
      )}
      <p className={styles.meta}>
        {quiz.access === 'editor' && <span className={styles.tag}>{de.quizzes.coAuthor}</span>}
        {quiz.access !== 'owner' && <span>{de.quizzes.by(quiz.owner.displayName)}</span>}
        <span className={cx(styles.status, quiz.playable && styles.playable)}>
          {quiz.playable ? de.quizzes.playable : de.quizzes.notPlayable}
        </span>
      </p>
      {quiz.description.trim() !== '' && <p className={styles.description}>{quiz.description}</p>}
      {editable && quiz.playable && (
        <div className={styles.quizActions}>
          <Button size="sm" disabled={openLobby.isPending} onClick={open}>
            {de.dashboard.openLobby}
          </Button>
        </div>
      )}
      {openLobby.isError && (
        <p role="alert" className={styles.error}>
          {de.dashboard.openLobbyFailed}
        </p>
      )}
    </article>
  );
}

/** Join by code, or pick one of the open games. */
function JoinGame() {
  const id = useId();
  const errorId = useId();
  const gamesId = useId();
  const [code, setCode] = useState('');
  const [invalid, setInvalid] = useState(false);
  const navigate = useNavigate();
  const games = useQuery(openGamesQuery);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = JoinCode.safeParse(code);
    if (!parsed.success) return setInvalid(true);
    void navigate(`/play/${parsed.data}`);
  };

  return (
    <>
      <form className={styles.create} onSubmit={submit} noValidate>
        <label htmlFor={id} className="visually-hidden">
          {de.dashboard.joinCode}
        </label>
        <input
          id={id}
          className={cx(styles.input, styles.codeInput)}
          value={code}
          maxLength={32}
          placeholder={de.dashboard.joinCode}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={invalid ? errorId : undefined}
          onChange={(event) => {
            setCode(event.target.value);
            setInvalid(false);
          }}
        />
        <Button type="submit" disabled={code.trim() === ''}>
          {de.dashboard.joinSubmit}
        </Button>
        {invalid && (
          <p id={errorId} role="alert" className={styles.error}>
            {de.dashboard.joinInvalid}
          </p>
        )}
      </form>
      <h3 id={gamesId} className={styles.subheading}>
        {de.dashboard.openGames}
      </h3>
      {games.isPending ? (
        <p className={styles.muted} aria-busy="true" />
      ) : !games.data || games.data.length === 0 ? (
        <p className={styles.muted}>{de.dashboard.noOpenGames}</p>
      ) : (
        <ul className={styles.games} aria-labelledby={gamesId}>
          {games.data.map((game) => (
            <li key={game.id}>
              <Link to={`/play/${game.code}`} className={styles.game}>
                <span
                  className={cx(styles.beacon, game.status === 'running' && styles.live)}
                  aria-hidden="true"
                />
                <span className={styles.gameTitle}>{game.quizTitle}</span>
                <span className={styles.tag}>
                  {game.status === 'running'
                    ? de.dashboard.gameStatus.running
                    : de.dashboard.gameStatus.lobby}
                </span>
                <span className={styles.gameMeta}>
                  {de.dashboard.gameMeta(game.host.displayName, game.players)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CreateQuizForm() {
  const id = useId();
  const [title, setTitle] = useState('');
  const create = useCreateQuiz();
  const navigate = useNavigate();
  const trimmed = title.trim();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (trimmed === '' || create.isPending) return;
    create.mutate(trimmed, {
      onSuccess: (quiz) => void navigate(`/quizzes/${quiz.id}/edit`),
    });
  };

  return (
    <form className={styles.create} onSubmit={submit}>
      <label htmlFor={id} className="visually-hidden">
        {de.quizzes.newTitle}
      </label>
      <input
        id={id}
        className={styles.input}
        value={title}
        maxLength={QUIZ_LIMITS.title}
        placeholder={de.quizzes.newTitle}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Button type="submit" disabled={trimmed === '' || create.isPending}>
        {de.quizzes.create}
      </Button>
      {create.isError && (
        <p role="alert" className={styles.error}>
          {de.quizzes.createFailed}
        </p>
      )}
    </form>
  );
}
