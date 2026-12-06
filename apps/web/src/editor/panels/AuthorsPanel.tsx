import type { UserRef } from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { useDeleteQuiz, usersQuery, useSetCollaborator } from '../../api/quizzes';
import { ArmedButton } from '../../components/ArmedButton';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { de } from '../../i18n/de';
import { useEditor, useEditorState } from '../context';
import styles from './Panel.module.css';

export function AuthorsPanel() {
  const { session, user } = useEditor();
  const owner = useEditorState((state) => state.owner);
  const collaborators = useEditorState((state) => state.collaborators);
  const isOwner = useEditorState((state) => state.access === 'owner');
  const users = useQuery({ ...usersQuery, enabled: isOwner });
  const setCollaborator = useSetCollaborator(session.quizId);
  const deleteQuiz = useDeleteQuiz();
  const navigate = useNavigate();
  const [pick, setPick] = useState('');

  const candidates = (users.data ?? []).filter(
    (candidate) => candidate.id !== owner?.id && !collaborators.some((c) => c.id === candidate.id),
  );
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!pick) return;
    setCollaborator.mutate({ userId: pick, add: true }, { onSuccess: () => setPick('') });
  };
  const remove = (collaborator: UserRef) =>
    setCollaborator.mutate(
      { userId: collaborator.id, add: false },
      {
        onSuccess: () => {
          // Leaving ends one's own access, so the editor makes no sense any more.
          if (collaborator.id === user.id) void navigate('/');
        },
      },
    );

  return (
    <div>
      <h3 className={styles.subheading}>{de.editor.authors.owner}</h3>
      {owner && <Person user={owner} />}

      <h3 className={styles.subheading}>{de.editor.authors.collaborators}</h3>
      {collaborators.length === 0 ? (
        <p className={styles.muted}>{de.editor.authors.none}</p>
      ) : (
        <ul className={styles.people}>
          {collaborators.map((collaborator) => (
            <li key={collaborator.id}>
              <Person user={collaborator} />
              {(isOwner || collaborator.id === user.id) && (
                <ArmedButton
                  size="sm"
                  aria-label={`${isOwner ? de.editor.authors.remove : de.editor.authors.leave}: ${collaborator.displayName}`}
                  disabled={setCollaborator.isPending}
                  onConfirm={() => remove(collaborator)}
                >
                  {isOwner ? de.editor.authors.remove : de.editor.authors.leave}
                </ArmedButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {isOwner && (
        <form className={styles.addForm} onSubmit={add}>
          <select
            className={styles.select}
            aria-label={de.editor.authors.pick}
            value={pick}
            onChange={(event) => setPick(event.target.value)}
          >
            <option value="">{de.editor.authors.pick} …</option>
            {candidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.displayName}
              </option>
            ))}
          </select>
          <Button type="submit" size="sm" disabled={!pick || setCollaborator.isPending}>
            {de.editor.authors.add}
          </Button>
        </form>
      )}
      {setCollaborator.isError && (
        <p role="alert" className={styles.error}>
          {de.editor.authors.failed}
        </p>
      )}
      <p className={styles.muted}>{de.editor.authors.hint}</p>

      {isOwner && (
        <div className={styles.danger}>
          <ArmedButton
            disabled={deleteQuiz.isPending}
            onConfirm={() =>
              deleteQuiz.mutate(session.quizId, { onSuccess: () => void navigate('/') })
            }
          >
            {de.editor.authors.danger}
          </ArmedButton>
          <p className={styles.muted}>{de.editor.authors.deleteHint}</p>
          {deleteQuiz.isError && (
            <p role="alert" className={styles.error}>
              {de.editor.authors.failed}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function Person({ user }: { user: UserRef }) {
  return (
    <span className={styles.person}>
      <Avatar src={user.avatarUrl} name={user.displayName} size={28} />
      {user.displayName}
    </span>
  );
}
