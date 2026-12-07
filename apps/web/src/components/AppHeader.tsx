import type { UserDto } from '@quizzer/shared';
import { Link } from 'react-router';
import { useLogout } from '../api/auth';
import { de } from '../i18n/de';
import styles from './AppHeader.module.css';
import { Avatar } from './Avatar';
import { Button } from './Button';
import { Logo } from './Logo';

export function AppHeader({ user }: { user: UserDto }) {
  const logout = useLogout();
  return (
    <header className={styles.header}>
      <div className={styles.brandArea}>
        <Link to="/" className={styles.brand}>
          <Logo className={styles.logo} />
        </Link>
      </div>
      <div className={styles.user}>
        <Avatar src={user.avatarUrl} name={user.displayName} />
        <span className={styles.name}>{user.displayName}</span>
        <Button
          variant="ghost"
          className={styles.logout}
          onClick={() => logout.mutate()}
          disabled={logout.isPending}
        >
          {de.header.logout}
        </Button>
      </div>
    </header>
  );
}
