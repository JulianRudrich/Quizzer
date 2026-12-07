import { expect, type Locator, type Page, test } from '@playwright/test';
import { png, wav } from './files';
import { person, uniqueName } from './helpers';

const question = (page: Page) => page.getByRole('dialog', { name: 'Geschichte für 200' });

/** Position and state of the page's clip in the question. */
async function clipPosition(page: Page) {
  return question(page)
    .locator('video[src]')
    .evaluate((element: HTMLVideoElement) => ({
      time: element.currentTime,
      paused: element.paused,
      at: Date.now(),
    }));
}

/** How far apart the two pages' clips are, in seconds (measured at the same moment). */
async function clipDistance(a: Page, b: Page) {
  const [first, second] = await Promise.all([clipPosition(a), clipPosition(b)]);
  const drift = first.paused ? 0 : (second.at - first.at) / 1000;
  return Math.abs(first.time + drift - second.time);
}

/** The image is shown and has loaded (it is not a broken link). */
async function expectLoaded(image: Locator) {
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.naturalWidth))
    .toBeGreaterThan(0);
}

test('an author adds an image and a sound, and the game plays them for everyone', async ({
  browser,
}) => {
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

    // It is uncovered in three pixelated stages; the editor previews them.
    await promptMedia
      .getByRole('group', { name: 'Aufdecken' })
      .getByRole('button', { name: 'Verpixelt' })
      .click();
    await promptMedia
      .getByRole('group', { name: 'Stufen' })
      .getByRole('button', { name: '3', exact: true })
      .click();
    const stages = promptMedia.getByRole('list', { name: 'Vorschau der Stufen' });
    await expectLoaded(stages.getByRole('img', { name: 'Stufe 3' }));
    await expect(stages.getByRole('img', { name: 'Stufe 1' })).toHaveAttribute(
      'src',
      /\/pixelate-3-0\?e=\d+&s=[\w-]+$/,
    );

    // … and a sound for the answer, which the server converts first.
    const answerMedia = host.page.getByRole('group', { name: 'Medien – Antwort' });
    await answerMedia
      .getByLabel('+ Audio oder Video')
      .setInputFiles({ name: 'bruellen.wav', mimeType: 'audio/wav', buffer: wav(6) });
    await expect(answerMedia.getByText(/^bruellen\.wav · 0:06(,\d)?$/)).toBeVisible();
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

    // Both see the question's image in its first stage, the host the whole image as well; the
    // player gets nothing of the answer yet.
    for (const page of [host.page, anna.page]) {
      await expect(question(page)).toContainText('Welcher Dino ist das?');
      await expectLoaded(question(page).getByRole('img', { name: 'Bild zur Frage' }));
      await expect(question(page).getByRole('status', { name: 'Stufe 1 von 3' })).toBeVisible();
    }
    const staged = question(anna.page).getByRole('img', { name: 'Bild zur Frage' });
    await expect(staged).toHaveAttribute('src', /\/pixelate-3-0\?/);
    await expectLoaded(
      question(host.page).getByRole('img', { name: 'Das ganze Bild – siehst nur du' }),
    );
    await expect(question(anna.page).getByRole('img', { name: /siehst nur du/ })).toHaveCount(0);

    // The host uncovers it a stage further.
    await question(host.page).getByRole('button', { name: 'Feiner' }).click();
    await expect(staged).toHaveAttribute('src', /\/pixelate-3-1\?/);
    await expectLoaded(staged);
    await expect(question(anna.page).getByRole('status', { name: 'Stufe 2 von 3' })).toBeVisible();
    await expect(question(anna.page)).not.toContainText('Ein T-Rex');
    await expect(question(anna.page).getByText('Audio-Clip')).toHaveCount(0);
    await expect(anna.page.locator('video[src]')).toHaveCount(0);

    // After the reveal everyone's browser loads the sound; the host sees when all are ready.
    await host.page.getByRole('button', { name: 'Antwort zeigen' }).click();
    await expect(question(anna.page).getByLabel('Antwort')).toHaveText('Ein T-Rex');
    // With the answer, the whole image.
    await expect(staged).toHaveAttribute('src', /\/main\?/);
    await expect(question(anna.page).getByText('Bereit', { exact: true })).toBeVisible();
    await expect(question(host.page).getByText('Alle bereit', { exact: true })).toBeVisible();

    // The host plays it: both browsers play the same moment of the clip.
    await host.page.getByRole('button', { name: 'Abspielen' }).click();
    for (const page of [host.page, anna.page]) {
      await expect(question(page).getByText('Läuft', { exact: true })).toBeVisible();
      await expect
        .poll(async () => {
          const { time, paused } = await clipPosition(page);
          return !paused && time > 0.7;
        })
        .toBe(true);
    }
    await expect.poll(() => clipDistance(host.page, anna.page)).toBeLessThan(0.4);

    // Paused, both stand at the same position.
    await host.page.getByRole('button', { name: 'Pause' }).click();
    for (const page of [host.page, anna.page]) {
      await expect(question(page).getByText('Pausiert', { exact: true })).toBeVisible();
      await expect.poll(async () => (await clipPosition(page)).paused).toBe(true);
    }
    await expect.poll(() => clipDistance(host.page, anna.page)).toBeLessThan(0.15);
    const sound = question(host.page).locator('video[src]');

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
