import { QUIZ_LIMITS, type UserDto } from '@quizzer/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { meQuery } from '../api/auth';
import { Avatar } from '../components/Avatar';
import { buttonClass } from '../components/Button';
import { Card } from '../components/Card';
import { DraftInput } from '../components/Field';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { connectSocket, getSocket } from '../realtime/socket';
import { EditorContext, useEditor, useEditorState, useOthers } from './context';
import styles from './Editor.module.css';
import { createMediaStore } from './media';
import { names, presenceColor } from './presence';
import { type EditorProblem, QuizEditorSession } from './session';
import { Workspace } from './Workspace';

/** The live editor of one quiz; remounted (`key`) for another quiz. */
export function Editor({ quizId, user }: { quizId: string; user: UserDto }) {
  const [session] = useState(() => new QuizEditorSession(getSocket(), quizId));
  const [media] = useState(createMediaStore);
  useEffect(() => {
    connectSocket();
    session.start();
    return () => session.dispose();
  }, [session]);
  const context = useMemo(() => ({ session, user, media }), [session, user, media]);

  return (
    <EditorContext value={context}>
      <EditorScreen />
    </EditorContext>
  );
}

function EditorScreen() {
  const status = useEditorState((state) => state.status);
  const problem = useEditorState((state) => state.problem);
  const save = useEditorState((state) => state.save);
  const connected = useEditorState((state) => state.connected);
  const queryClient = useQueryClient();

  useUnsavedChangesWarning(status === 'ready' && save !== 'saved');
  useEffect(() => {
    // The login has ended: the page shows the login again, which comes back here.
    if (problem === 'UNAUTHENTICATED') {
      void queryClient.invalidateQueries({ queryKey: meQuery.queryKey });
    }
  }, [problem, queryClient]);

  return (
    <div className={styles.page}>
      <EditorHeader />
      {status === 'ready' && !connected && (
        <p className={styles.banner} role="status">
          {de.editor.offline}
        </p>
      )}
      {status === 'closed' && problem ? (
        <ProblemView problem={problem} />
      ) : status === 'loading' ? (
        <p className={styles.loading} aria-busy="true">
          {de.editor.loading}
        </p>
      ) : (
        <Workspace />
      )}
    </div>
  );
}

function EditorHeader() {
  const { session } = useEditor();
  const quiz = useEditorState((state) => state.quiz);
  const status = useEditorState((state) => state.status);
  const save = useEditorState((state) => state.save);

  return (
    <header className={styles.header}>
      <Link to="/" className={buttonClass('ghost', { size: 'sm' })}>
        {de.editor.back}
      </Link>
      {quiz && status === 'ready' ? (
        <DraftInput
          className={styles.title}
          value={quiz.title}
          maxLength={QUIZ_LIMITS.title}
          aria-label={de.editor.title}
          isValid={(title) => title.trim() !== ''}
          onFocus={() => session.focus({ kind: 'meta' })}
          onCommit={(title) => session.edit({ type: 'setMeta', title })}
        />
      ) : (
        <span className={styles.title}>{quiz?.title}</span>
      )}
      <div className={styles.headerEnd}>
        <PresenceList />
        {status === 'ready' && (
          <span className={cx(styles.save, styles[save])} role="status">
            {de.editor.save[save]}
          </span>
        )}
      </div>
    </header>
  );
}

function PresenceList() {
  const others = useOthers();
  if (others.length === 0) return null;
  return (
    <ul
      className={styles.presence}
      aria-label={`${de.editor.presence}: ${names(others.map((entry) => entry.user))}`}
    >
      {others.map(({ user }) => (
        <li
          key={user.id}
          title={user.displayName}
          style={{ '--who': presenceColor(user.id) } as CSSProperties}
        >
          <Avatar src={user.avatarUrl} name={user.displayName} size={32} />
        </li>
      ))}
    </ul>
  );
}

function ProblemView({ problem }: { problem: EditorProblem }) {
  return (
    <Card className={styles.problem}>
      <p role="alert">{de.editor.problems[problem]}</p>
      <Link to="/" className={buttonClass('gold')}>
        {de.editor.toDashboard}
      </Link>
    </Card>
  );
}

/** Asks before the tab closes while edits are not saved yet. */
function useUnsavedChangesWarning(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [active]);
}
