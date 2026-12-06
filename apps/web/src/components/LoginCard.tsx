import { LoginError } from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router';
import { discordLoginUrl, providersQuery, useDevLogin } from '../api/auth';
import { de } from '../i18n/de';
import styles from '../pages/Gate.module.css';
import { Button, buttonClass } from './Button';
import { Card } from './Card';
import { ServerStatus } from './ServerStatus';

function DevLoginForm() {
  const devLogin = useDevLogin();
  const [name, setName] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed) devLogin.mutate(trimmed);
  }

  return (
    <form className={styles.devForm} onSubmit={submit}>
      <p className={styles.devTitle}>{de.login.devTitle}</p>
      <label className={styles.field}>
        {de.login.devName}
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={32}
          autoComplete="off"
          required
        />
      </label>
      <Button type="submit" variant="ghost" block disabled={devLogin.isPending}>
        {de.login.devSubmit}
      </Button>
      {devLogin.isError && (
        <p className={styles.hint} role="alert">
          {de.login.errors.failed}
        </p>
      )}
    </form>
  );
}

export function LoginCard({ returnTo }: { returnTo: string }) {
  const { data: providers } = useQuery(providersQuery);
  const [searchParams] = useSearchParams();
  const loginError = LoginError.safeParse(searchParams.get('login'));

  return (
    <Card title={de.login.title}>
      <p className={styles.lead}>{de.login.lead}</p>
      {loginError.success && (
        <p className={styles.error} role="alert">
          {de.login.errors[loginError.data]}
        </p>
      )}
      {providers?.discord === false ? (
        <>
          <Button variant="discord" block disabled>
            {de.login.discord}
          </Button>
          <p className={styles.hint}>{de.login.discordMissing}</p>
        </>
      ) : (
        <a className={buttonClass('discord', { block: true })} href={discordLoginUrl(returnTo)}>
          {de.login.discord}
        </a>
      )}
      {providers?.devLogin && <DevLoginForm />}
      <ServerStatus />
    </Card>
  );
}
