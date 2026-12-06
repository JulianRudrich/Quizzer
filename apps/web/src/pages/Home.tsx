import { Dashboard } from './Dashboard';
import { RequireUser } from './RequireUser';

export function Home() {
  return <RequireUser>{(user) => <Dashboard user={user} />}</RequireUser>;
}
