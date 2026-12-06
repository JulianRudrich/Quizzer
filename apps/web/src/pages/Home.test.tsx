import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, mockApi, renderRoute, unauthenticated } from '../test-utils';

const health = () => jsonResponse({ ok: true, appName: 'Testpardy' });
const anna = { id: 'u1', displayName: 'Anna', avatarUrl: null, isAdmin: false };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Home when logged out', () => {
  it('shows the server-configured name, the Discord login and the server status', async () => {
    mockApi({
      'GET /api/health': health,
      'GET /api/me': unauthenticated,
      'GET /api/auth/providers': () => jsonResponse({ discord: true, devLogin: false }),
    });

    renderRoute('/');

    expect(await screen.findByRole('heading', { level: 1, name: 'Testpardy' })).toBeTruthy();
    const discord = await screen.findByRole('link', { name: 'Mit Discord anmelden' });
    expect(discord.getAttribute('href')).toBe('/api/auth/discord/login?returnTo=%2F');
    expect(await screen.findByText('Server verbunden')).toBeTruthy();
    expect(screen.queryByText('Entwicklungs-Login')).toBeNull();
  });

  it('explains a cancelled Discord login', async () => {
    mockApi({
      'GET /api/health': health,
      'GET /api/me': unauthenticated,
      'GET /api/auth/providers': () => jsonResponse({ discord: true, devLogin: false }),
    });

    renderRoute('/?login=denied');

    expect((await screen.findByRole('alert')).textContent).toContain('Anmeldung abgebrochen');
  });

  it('keeps working when the server is down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    renderRoute('/');

    expect(await screen.findByText('Server nicht erreichbar')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Dinopardy!' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Mit Discord anmelden' })).toBeTruthy();
  });
});

describe('dev login', () => {
  it('logs in by name, shows the dashboard and logs out again', async () => {
    let loggedIn = false;
    const fetchMock = mockApi({
      'GET /api/health': health,
      'GET /api/me': () => (loggedIn ? jsonResponse({ user: anna }) : unauthenticated()),
      'GET /api/auth/providers': () => jsonResponse({ discord: false, devLogin: true }),
      'POST /api/auth/dev-login': () => {
        loggedIn = true;
        return jsonResponse({ user: anna });
      },
      'POST /api/auth/logout': () => {
        loggedIn = false;
        return new Response(null, { status: 204 });
      },
    });

    renderRoute('/');

    // Without Discord configured, its button is shown disabled with an explanation.
    expect(await screen.findByText(/nicht eingerichtet/)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Mit Discord anmelden' }).hasAttribute('disabled'),
    ).toBe(true);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Anna ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Als Testnutzer anmelden' }));

    expect(await screen.findByRole('heading', { name: 'Hallo, Anna!' })).toBeTruthy();
    const loginCall = fetchMock.mock.calls.find(([url]) => url === '/api/auth/dev-login');
    expect(loginCall?.[1]?.body).toBe(JSON.stringify({ name: 'Anna' }));

    fireEvent.click(screen.getByRole('button', { name: 'Abmelden' }));

    expect(await screen.findByRole('heading', { name: 'Anmelden' })).toBeTruthy();
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/logout')).toBe(true);
  });
});

describe('other pages', () => {
  it('explains missing server membership', async () => {
    mockApi({ 'GET /api/health': health });

    renderRoute('/no-access');

    expect(await screen.findByRole('heading', { name: 'Kein Zugang' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Erneut anmelden' }).getAttribute('href')).toBe(
      '/api/auth/discord/login?returnTo=%2F',
    );
  });

  it('renders the not-found page for unknown routes', async () => {
    mockApi({ 'GET /api/health': health });

    renderRoute('/gibt-es-nicht');

    expect(await screen.findByRole('heading', { name: 'Seite nicht gefunden' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Zur Startseite' }).getAttribute('href')).toBe('/');
  });
});
