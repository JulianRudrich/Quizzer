import { expect, test } from '@playwright/test';

test('home shows the logo, the login card and a healthy server', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'Dinopardy!' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
  await expect(page.getByText('Server verbunden')).toBeVisible();
  await expect(page).toHaveTitle('Dinopardy!');

  // Fonts are self-hosted and must be loaded before the first paint. document.fonts.check()
  // also passes for a family that was never registered, so look for loaded faces instead.
  const loaded = await page.evaluate(() =>
    [...document.fonts]
      .filter((face) => face.status === 'loaded')
      .map((face) => face.family.replace(/["']/g, '')),
  );
  expect(loaded).toEqual(
    expect.arrayContaining(['Bricolage Grotesque Variable', 'Inter Variable']),
  );
});

test('deep links boot the SPA and unknown pages offer a way back', async ({ page }) => {
  await page.goto('/gibt-es-nicht');

  await expect(page.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeVisible();
  await page.getByRole('link', { name: 'Zur Startseite' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
});
