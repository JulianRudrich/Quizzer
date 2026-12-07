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
const ImportPage = lazy(async () => ({
  default: (await import('./import/ImportPage')).ImportPage,
}));

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      { index: true, element: <Home /> },
      {
        path: 'quizzes/:quizId/edit',
        element: (
          <Suspense fallback={<main aria-busy="true" />}>
            <EditorPage />
          </Suspense>
        ),
      },
      {
        path: 'play/:code',
        element: (
          <Suspense fallback={<main aria-busy="true" />}>
            <PlayPage />
          </Suspense>
        ),
      },
      {
        path: 'import',
        element: (
          <Suspense fallback={<main aria-busy="true" />}>
            <ImportPage />
          </Suspense>
        ),
      },
      { path: 'no-access', element: <NoAccess /> },
      { path: '*', element: <NotFound /> },
    ],
  },
];
