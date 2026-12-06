import { expect, test } from '@playwright/test';

test('home shows the logo, the login card and a healthy server', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByRole('heading', { level: 1, name: 'Dinopardy!' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
  await expect(page.getByText('Server verbunden')).toBeVisible();
  await expect(page).toHaveTitle('Dinopardy!');

  // Fonts are self-hosted and must be loaded before the first paint.
  const fontsReady = await page.evaluate(() =>
    ['700 40px "Fredoka"', '500 20px "Oswald"', '400 20px "Alfa Slab One"'].every((font) =>
      document.fonts.check(font),
    ),
  );
  expect(fontsReady).toBe(true);
});

test('deep links boot the SPA and unknown pages offer a way back', async ({ page }) => {
  await page.goto('/gibt-es-nicht');

  await expect(page.getByRole('heading', { name: 'Seite nicht gefunden' })).toBeVisible();
  await page.getByRole('link', { name: 'Zur Startseite' }).click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
});
