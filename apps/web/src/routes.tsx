import { lazy, Suspense } from 'react';
import type { RouteObject } from 'react-router';
import { Layout } from './components/Layout';
import { ErrorPage } from './pages/ErrorPage';
import { Home } from './pages/Home';
import { NoAccess } from './pages/NoAccess';
import { NotFound } from './pages/NotFound';

// Loaded on demand: most visits only need the dashboard.
const EditorPage = lazy(async () => ({ default: (await import('./pages/EditorPage')).EditorPage }));
const PlayPage = lazy(async () => ({ default: (await import('./pages/PlayPage')).PlayPage }));
const PresentPage = lazy(async () => ({
  default: (await import('./pages/PresentPage')).PresentPage,
}));
const ImportPage = lazy(async () => ({
  default: (await import('./import/ImportPage')).ImportPage,
}));
const LeaderboardPage = lazy(async () => ({
  default: (await import('./stats/LeaderboardPage')).LeaderboardPage,
}));
const HistoryPage = lazy(async () => ({
  default: (await import('./stats/HistoryPage')).HistoryPage,
}));
const ReportPage = lazy(async () => ({
  default: (await import('./stats/ReportPage')).ReportPage,
}));

const loading = <main aria-busy="true" />;

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      { index: true, element: <Home /> },
      {
        path: 'quizzes/:quizId/edit',
        element: (
          <Suspense fallback={loading}>
            <EditorPage />
          </Suspense>
        ),
      },
      {
        path: 'play/:code',
        element: (
          <Suspense fallback={loading}>
            <PlayPage />
          </Suspense>
        ),
      },
      {
        path: 'play/:code/present',
        element: (
          <Suspense fallback={loading}>
            <PresentPage />
          </Suspense>
        ),
      },
      {
        path: 'import',
        element: (
          <Suspense fallback={loading}>
            <ImportPage />
          </Suspense>
        ),
      },
      {
        path: 'leaderboard',
        element: (
          <Suspense fallback={loading}>
            <LeaderboardPage />
          </Suspense>
        ),
      },
      {
        path: 'history',
        element: (
          <Suspense fallback={loading}>
            <HistoryPage />
          </Suspense>
        ),
      },
      {
        path: 'history/:gameId',
        element: (
          <Suspense fallback={loading}>
            <ReportPage />
          </Suspense>
        ),
      },
      { path: 'no-access', element: <NoAccess /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];
