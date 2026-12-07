import { expect, type Locator, type Page, test } from '@playwright/test';
import { png, wav } from './files';
import { person, uniqueName } from './helpers';

const question = (page: Page) => page.getByRole('dialog', { name: 'Geschichte für 200' });

/** The image is shown and has loaded (it is not a broken link). */
async function expectLoaded(image: Locator) {
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0);
}

test('an author adds an image and a sound, and the game shows them', async ({ browser }) => {
  test.slow();
  const host = await person(browser, 'Hanna');
  const anna = await person(browser, 'Anna');

  try {
    const title = uniqueName('Medien');
    await host.page.getByLabel('Titel des neuen Quiz').fill(title);
    await host.page.getByRole('button', { name: 'Neues Quiz' }).click();
    await expect(host.page.getByRole('textbox', { name: 'Titel des Quiz' })).toHaveValue(title);
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    await host.page.getByLabel('Frage', { exact: true }).fill('Welcher Dino ist das?');
    await host.page.getByLabel('Antwort', { exact: true }).fill('Ein T-Rex');

    // An image for the question …
    const promptMedia = host.page.getByRole('group', { name: 'Medien – Frage' });
    await promptMedia
      .getByLabel('+ Bild')
      .setInputFiles({ name: 'dino.png', mimeType: 'image/png', buffer: png(640, 480) });
    await expectLoaded(promptMedia.getByRole('img', { name: 'Bild zur Frage' }));
    await expect(promptMedia.getByText('dino.png')).toBeVisible();

    // … and a sound for the answer, which the server converts first.
    const answerMedia = host.page.getByRole('group', { name: 'Medien – Antwort' });
    await answerMedia
      .getByLabel('+ Audio oder Video')
      .setInputFiles({ name: 'bruellen.wav', mimeType: 'audio/wav', buffer: wav(2) });
    await expect(answerMedia.getByText(/^bruellen\.wav · 0:02(,\d)?$/)).toBeVisible();
    await expect(answerMedia.locator('audio')).toBeAttached({ timeout: 20_000 });
    await expect(answerMedia.getByRole('status')).toHaveCount(0);

    // The clip plays from 0:00,5 on.
    await answerMedia.getByRole('textbox', { name: 'Start' }).fill('0,5');
    await expect(
      host.page.getByRole('button', { name: 'Geschichte für 200, mit Bild, mit Audio' }),
    ).toBeVisible();
    await expect(host.page.getByRole('status')).toHaveText('Gespeichert');

    // Once processed, the quiz is ready to play.
    await host.page.goto('/');
    const item = host.page.getByRole('listitem').filter({ hasText: title });
    await expect(item.getByText('Spielbereit')).toBeVisible();
    await item.getByRole('button', { name: 'Lobby öffnen' }).click();
    await expect(host.page).toHaveURL(/\/play\/[A-HJ-NP-Z2-9]{6}$/);
    const code = new URL(host.page.url()).pathname.split('/').pop()!;
    await anna.page.getByLabel('Beitrittscode').fill(code);
    await anna.page.getByRole('button', { name: 'Beitreten' }).click();
    await expect(
      anna.page.getByText('Gleich geht’s los – der Host startet das Spiel.'),
    ).toBeVisible();
    await host.page.getByRole('button', { name: 'Spiel starten' }).click();
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();

    // Both see the question's image; the player gets nothing of the answer yet.
    for (const page of [host.page, anna.page]) {
      await expect(question(page)).toContainText('Welcher Dino ist das?');
      await expectLoaded(question(page).getByRole('img', { name: 'Bild zur Frage' }));
    }
    await expect(question(anna.page)).not.toContainText('Ein T-Rex');
    await expect(question(anna.page).getByText('Audio-Clip')).toHaveCount(0);
    await expect(anna.page.locator('audio, video')).toHaveCount(0);

    // After the reveal the host has a player for the sound, and the players are told about it.
    await host.page.getByRole('button', { name: 'Antwort zeigen' }).click();
    await expect(question(anna.page).getByLabel('Antwort')).toHaveText('Ein T-Rex');
    await expect(
      question(anna.page).getByText('Zu dieser Frage gehört ein Clip, den der Host abspielt.'),
    ).toBeVisible();
    const sound = question(host.page).getByLabel('Audio-Clip');
    await expect(sound).toBeAttached();

    // The converted file is served by its signed link, also in parts (as players seek).
    const source = await sound.getAttribute('src');
    expect(source).toMatch(/^\/m\/[0-9a-f-]{36}\/main\?e=\d+&s=[\w-]+$/);
    const part = await host.page.request.get(source!, { headers: { Range: 'bytes=0-99' } });
    expect(part.status()).toBe(206);
    expect(part.headers()['content-type']).toBe('audio/mp4');
    expect((await part.body()).length).toBe(100);
    const forged = await host.page.request.get(source!.replace(/s=[\w-]+$/, 's=forged'));
    expect(forged.status()).toBe(403);
  } finally {
    await host.context.close();
    await anna.context.close();
  }
});
