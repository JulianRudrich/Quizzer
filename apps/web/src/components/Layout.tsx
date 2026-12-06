import { Outlet } from 'react-router';
import { useAppName } from '../hooks/useAppName';

export function Layout() {
  const appName = useAppName();
  return (
    <>
      {/* React 19 hoists <title> into <head>. */}
      <title>{appName}</title>
      <Outlet />
    </>
  );
}
