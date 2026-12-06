import { type Browser, expect, type Page, test } from '@playwright/test';

function uniqueName(prefix: string) {
  return `${prefix} ${Math.random().toString(36).slice(2, 7)}`;
}

async function devLogin(page: Page, name: string) {
  await page.goto('/');
  await page.getByLabel('Name').fill(name);
  await page.getByRole('button', { name: 'Als Testnutzer anmelden' }).click();
  await expect(page.getByRole('heading', { name: `Hallo, ${name}!` })).toBeVisible();
}

/** A person in their own browser, logged in. */
async function person(browser: Browser, prefix: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  const name = uniqueName(prefix);
  await devLogin(page, name);
  return { context, page, name };
}

test('two authors edit the same quiz at the same time', async ({ browser }) => {
  const anna = await person(browser, 'Anna');
  const ben = await person(browser, 'Ben');
  try {
    // Anna creates a quiz and lands in its editor.
    const title = uniqueName('Quiz');
    await anna.page.getByLabel('Titel des neuen Quiz').fill(title);
    await anna.page.getByRole('button', { name: 'Neues Quiz' }).click();
    await expect(anna.page).toHaveURL(/\/quizzes\/[0-9a-f-]{36}\/edit$/);
    await expect(anna.page.getByRole('textbox', { name: 'Titel des Quiz' })).toHaveValue(title);

    // Ben sees that the quiz exists, but cannot open it.
    await ben.page.reload();
    await expect(ben.page.getByText(title)).toBeVisible();
    await expect(ben.page.getByRole('link', { name: title })).toHaveCount(0);

    // Anna makes Ben a co-author; now he can open it from his dashboard.
    await anna.page.getByRole('button', { name: 'Autoren' }).click();
    await anna.page
      .getByRole('combobox', { name: 'Person auswählen' })
      .selectOption({ label: ben.name });
    await anna.page.getByRole('button', { name: 'Hinzufügen' }).click();
    await expect(anna.page.getByRole('button', { name: `Entfernen: ${ben.name}` })).toBeVisible();

    await ben.page.reload();
    await ben.page.getByRole('link', { name: title }).click();
    await expect(ben.page.getByRole('group', { name: 'Spielbrett' })).toBeVisible();

    // Each sees the other in the editor, and where the other is working.
    await expect(
      anna.page.getByRole('list', { name: `Gerade im Editor: ${ben.name}` }),
    ).toBeVisible();
    await expect(
      ben.page.getByRole('list', { name: `Gerade im Editor: ${anna.name}` }),
    ).toBeVisible();
    await anna.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    await expect(
      ben.page.getByRole('button', { name: 'Geschichte für 200' }).getByText('A', { exact: true }),
    ).toBeVisible();

    // They type at the same time: Anna a question, Ben the name of another category.
    const benCategory = ben.page.getByRole('textbox', { name: 'Name der Kategorie 2' });
    await benCategory.fill('');
    await Promise.all([
      anna.page
        .getByLabel('Frage', { exact: true })
        .pressSequentially('Wer erfand den Buchdruck?', { delay: 15 }),
      benCategory.pressSequentially('Erdkunde', { delay: 25 }),
    ]);
    await expect(ben.page.getByRole('button', { name: 'Geschichte für 200' })).toContainText(
      'Wer erfand den Buchdruck?',
    );
    await expect(anna.page.getByRole('textbox', { name: 'Name der Kategorie 2' })).toHaveValue(
      'Erdkunde',
    );

    // Structural edits arrive too.
    await ben.page.getByRole('button', { name: '+ Kategorie' }).click();
    await expect(anna.page.getByRole('textbox', { name: 'Name der Kategorie 7' })).toBeVisible();

    // Everything is stored: after a reload both edits are still there.
    await expect(anna.page.getByRole('status')).toHaveText('Gespeichert');
    await expect(ben.page.getByRole('status')).toHaveText('Gespeichert');
    await anna.page.reload();
    await expect(anna.page.getByRole('textbox', { name: 'Name der Kategorie 2' })).toHaveValue(
      'Erdkunde',
    );
    await expect(anna.page.getByRole('button', { name: 'Geschichte für 200' })).toContainText(
      'Wer erfand den Buchdruck?',
    );

    // Removing Ben as co-author closes his editor.
    await anna.page.getByRole('button', { name: 'Autoren' }).click();
    await anna.page.getByRole('button', { name: `Entfernen: ${ben.name}` }).click();
    await anna.page.getByRole('button', { name: `Entfernen: ${ben.name} – Wirklich?` }).click();
    await expect(ben.page.getByRole('alert')).toHaveText('Du bist kein Co-Autor dieses Quiz mehr.');
  } finally {
    await anna.context.close();
    await ben.context.close();
  }
});
