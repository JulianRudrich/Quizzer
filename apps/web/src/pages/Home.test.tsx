import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, renderRoute } from '../test-utils';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Home', () => {
  it('shows the app name from the server and the Discord login', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(jsonResponse({ ok: true, appName: 'Testpardy' })),
    );
    vi.stubGlobal('fetch', fetchMock);

    renderRoute('/');

    expect(await screen.findByRole('heading', { level: 1, name: 'Testpardy' })).toBeTruthy();
    expect(await screen.findByText('Server verbunden')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mit Discord anmelden' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/health', expect.anything());
  });

  it('falls back to the default name and reports an unreachable server', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    renderRoute('/');

    // The health query retries once (after ~1 s) before reporting the server as unreachable.
    expect(await screen.findByText('Server nicht erreichbar', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Dinopardy!' })).toBeTruthy();
  });

  it('renders the not-found page for unknown routes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ ok: true, appName: 'X' }))),
    );

    renderRoute('/gibt-es-nicht');

    expect(await screen.findByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zur Startseite' }).getAttribute('href')).toBe('/');
  });
});
