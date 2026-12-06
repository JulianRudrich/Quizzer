import { expect, type Page, test } from '@playwright/test';

function uniqueName(prefix: string) {
  return `${prefix} ${Math.random().toString(36).slice(2, 7)}`;
}

async function devLogin(page: Page, name: string) {
  await page.goto('/');
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Als Testnutzer anmelden' }).click();
  await expect(page.getByRole('heading', { name: `Hallo, ${name}!` })).toBeVisible();
}

test('dev login survives a reload and logout ends the session', async ({ page }) => {
  const name = uniqueName('Anna');
  await devLogin(page, name);

  await page.reload();
  await expect(page.getByRole('heading', { name: `Hallo, ${name}!` })).toBeVisible();

  await page.getByRole('button', { name: 'Abmelden' }).click();
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('heading', { name: 'Anmelden' })).toBeVisible();
  const me = await page.request.get('/api/me');
  expect(me.status()).toBe(401);
});

test('separate browsers get separate sessions', async ({ browser }) => {
  const anna = await browser.newContext();
  const ben = await browser.newContext();
  try {
    const annaPage = await anna.newPage();
    const benPage = await ben.newPage();
    const annaName = uniqueName('Anna');
    const benName = uniqueName('Ben');

    await devLogin(annaPage, annaName);
    await devLogin(benPage, benName);

    await annaPage.reload();
    await expect(annaPage.getByRole('heading', { name: `Hallo, ${annaName}!` })).toBeVisible();
    const session = (await anna.cookies()).find((cookie) => cookie.name === 'quizzer_sid');
    expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
  } finally {
    await anna.close();
    await ben.close();
  }
});
