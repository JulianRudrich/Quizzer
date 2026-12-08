import { expect, type Page, test } from '@playwright/test';
import { wav } from './files';
import { person, uniqueName } from './helpers';

const question = (page: Page) => page.getByRole('dialog', { name: 'Geschichte für 200' });

/** Position, state and volume of the page's clip in the question. */
async function clipState(page: Page) {
  return question(page)
    .locator('video[src]')
    .evaluate((element: HTMLVideoElement) => ({
      time: element.currentTime,
      paused: element.paused,
      volume: element.volume,
      at: Date.now(),
    }));
}

test('the host shows the game in a window of its own, to share in the stream', async ({
  browser,
}) => {
  test.slow();
  const host = await person(browser, 'Hanna');
  const anna = await person(browser, 'Anna');

  try {
    // A question with a sound, to play before the answer.
    const title = uniqueName('Stream');
    await host.page.getByLabel('Titel des neuen Quiz').fill(title);
    await host.page.getByRole('button', { name: 'Neues Quiz' }).click();
    await expect(host.page.getByRole('textbox', { name: 'Titel des Quiz' })).toHaveValue(title);
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    await host.page.getByLabel('Frage', { exact: true }).fill('Wer brüllt da?');
    await host.page.getByLabel('Antwort', { exact: true }).fill('Ein T-Rex');
    const promptMedia = host.page.getByRole('group', { name: 'Medien – Frage' });
    await promptMedia
      .getByLabel('+ Audio oder Video')
      .setInputFiles({ name: 'bruellen.wav', mimeType: 'audio/wav', buffer: wav(6) });
    await expect(promptMedia.locator('audio')).toBeAttached({ timeout: 20_000 });
    await expect(host.page.getByRole('status')).toHaveText('Gespeichert');

    await host.page.goto('/');
    const item = host.page.getByRole('listitem').filter({ hasText: title });
    await expect(item.getByText('Spielbereit')).toBeVisible();
    await item.getByRole('button', { name: 'Lobby öffnen' }).click();
    await expect(host.page).toHaveURL(/\/play\/[A-HJ-NP-Z2-9]{6}$/);
    const code = new URL(host.page.url()).pathname.split('/').pop()!;

    // From the header, the presentation opens in a window of its own; it starts with sound.
    const [present] = await Promise.all([
      host.page.waitForEvent('popup'),
      host.page.getByRole('link', { name: 'Präsentation' }).click(),
    ]);
    await expect(present).toHaveURL(new RegExp(`/play/${code}/present$`));
    await present
      .getByRole('dialog', { name: title })
      .getByRole('button', { name: 'Mit Ton starten' })
      .click();
    const invite = present.getByRole('region', { name: 'Mitspielen mit dem Code' });
    await expect(invite).toContainText(code);
    await expect(invite).toContainText(`${new URL(present.url()).host}/play/${code}`);
    const toolbar = present.getByRole('toolbar', { name: 'Präsentation' });
    await expect(toolbar.getByRole('button', { name: 'Ton' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // Opened again, the same window comes forward without loading again (it would ask about
    // the sound again).
    let loads = 0;
    present.on('load', () => (loads += 1));
    await host.page.getByRole('link', { name: 'Präsentation' }).click();
    await present.waitForTimeout(500);
    expect(loads).toBe(0);
    expect(host.context.pages()).toHaveLength(2);

    // The presentation watches: it is no player.
    await anna.page.getByLabel('Beitrittscode').fill(code);
    await anna.page.getByRole('button', { name: 'Beitreten' }).click();
    await expect(present.getByText(anna.name)).toBeVisible();
    await expect(host.page.getByRole('region', { name: /^Spieler \(1 von 6\)$/ })).toBeVisible();
    await host.page.getByRole('button', { name: 'Spiel starten' }).click();
    await expect(present.getByRole('region', { name: 'Spielbrett' })).toBeVisible();
    await expect(present.getByText('Mitspielen', { exact: true })).toBeVisible();

    // The question in large, without its answer; the host waits only for the player's browser.
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    await expect(question(present)).toContainText('Wer brüllt da?');
    await expect(question(present)).not.toContainText('Ein T-Rex');
    await expect(question(present).getByRole('button')).toHaveCount(0);
    await expect(question(host.page).getByText('Alle bereit', { exact: true })).toBeVisible();

    // The host plays the sound: the presentation plays it with the player.
    await question(host.page).getByRole('button', { name: 'Abspielen' }).click();
    await expect(question(present).getByText('Läuft', { exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const { time, paused, volume } = await clipState(present);
        return !paused && time > 0.3 && volume === 0.8;
      })
      .toBe(true);
    await expect
      .poll(async () => {
        const [first, second] = await Promise.all([clipState(present), clipState(anna.page)]);
        return Math.abs(first.time + (second.at - first.at) / 1000 - second.time);
      })
      .toBeLessThan(0.4);

    // M silences the presentation only.
    await present.keyboard.press('m');
    await expect(toolbar.getByRole('button', { name: 'Ton' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect.poll(async () => (await clipState(present)).volume).toBe(0);
    expect((await clipState(anna.page)).volume).toBe(0.8);

    // The answer appears once the host reveals it.
    await host.page.getByRole('button', { name: 'Antwort zeigen' }).click();
    await expect(question(present).getByLabel('Antwort')).toHaveText('Ein T-Rex');
  } finally {
    await host.context.close();
    await anna.context.close();
  }
});
