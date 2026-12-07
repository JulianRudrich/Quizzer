import { readFileSync } from 'node:fs';
import { expect, type Page, test } from '@playwright/test';
import { wav } from './files';
import { person, uniqueName } from './helpers';

/** The export snippet, as the import page offers it for copying. */
const snippet = readFileSync(
  new URL('../../../tools/legacy-export/export-snippet.js', import.meta.url),
  'utf8',
);

/**
 * The old Dinopardy as the game master's browser kept it (see docs/legacy-rules.md): the
 * quiz in localStorage, images as JPEG data URLs from a canvas, MP3s in IndexedDB.
 */
async function oldDinopardy(page: Page) {
  await page.route('http://old-dinopardy.test/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><title>Dinopardy!</title>',
    }),
  );
  await page.goto('http://old-dinopardy.test/');
  await page.evaluate(
    async (sound: number[]) => {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 240;
      const context = canvas.getContext('2d')!;
      const gradient = context.createLinearGradient(0, 0, 320, 240);
      gradient.addColorStop(0, '#2d5a4e');
      gradient.addColorStop(1, '#ffb53c');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 320, 240);
      const picture = canvas.toDataURL('image/jpeg', 0.78);

      localStorage.setItem(
        'quiz-board-data',
        JSON.stringify({
          boards: [
            {
              cats: ['Dinos', 'Musik', 'Filme', 'Sport', 'Essen', 'Natur'],
              q: { '0-200': 'Wer brüllt hier?', '1-300': 'Welches Lied ist das?' },
              a: { '0-200': 'Ein T-Rex', '1-300': 'Die Dino-Hymne' },
              aud: { '1-300': { name: 'hymne.wav', size: sound.length } },
            },
            {
              cats: ['Allgemeinwissen', 'Natur', 'Technik', 'Kunst', 'Essen', 'Reisen'],
              q: {},
              a: {},
              aud: {},
            },
          ],
        }),
      );
      localStorage.setItem(
        'quiz-board-images',
        JSON.stringify({ boards: [{ '0-200': picture }, {}] }),
      );
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('quiz-board', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('audio');
        request.onerror = () => reject(request.error ?? new Error('indexedDB'));
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('audio', 'readwrite');
          const file = new File([new Uint8Array(sound)], 'hymne.wav', { type: 'audio/wav' });
          tx.objectStore('audio').put(file, '0:1-300');
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error ?? new Error('indexedDB'));
        };
      });
    },
    [...wav(2)],
  );
}

test('a quiz from the old Dinopardy comes over with its picture and sound, ready to play', async ({
  browser,
}) => {
  test.slow();
  const author = await person(browser, 'Olli');

  try {
    // In the old app: the snippet from the import page downloads the export.
    const old = await author.context.newPage();
    await oldDinopardy(old);
    const [download] = await Promise.all([old.waitForEvent('download'), old.evaluate(snippet)]);
    expect(download.suggestedFilename()).toBe('dinopardy-export.json');
    const exported = await download.path();
    await old.close();

    const page = author.page;
    await page.getByRole('link', { name: 'Altes Dinopardy importieren →' }).click();
    await expect(
      page.getByRole('heading', { name: 'Altes Dinopardy importieren', level: 1 }),
    ).toBeVisible();
    await page.locator('input[type="file"]').setInputFiles(exported);
    for (const stat of ['1 Runde', '2 Fragen', '2 Antworten', '1 Bild', '1 MP3']) {
      await expect(page.getByText(stat, { exact: true })).toBeVisible();
    }
    await expect(page.getByRole('table', { name: 'Runde 1 · 200–500 Punkte' })).toBeVisible();
    const title = uniqueName('Altes Dinopardy');
    await page.getByLabel('Titel des Quiz').fill(title);
    await page.getByRole('button', { name: 'Quiz anlegen' }).click();

    // The editor opens with the old questions, the picture and the sound.
    await expect(page).toHaveURL(/\/quizzes\/[\w-]+\/edit$/);
    await expect(page.getByRole('textbox', { name: 'Titel des Quiz' })).toHaveValue(title);
    await page.getByRole('button', { name: 'Dinos für 200' }).click();
    await expect(page.getByLabel('Frage', { exact: true })).toHaveValue('Wer brüllt hier?');
    await expect(page.getByLabel('Antwort', { exact: true })).toHaveValue('Ein T-Rex');
    const promptMedia = page.getByRole('group', { name: 'Medien – Frage' });
    await expect(promptMedia.getByRole('img', { name: 'Bild zur Frage' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(promptMedia.getByText('Dinos 200.jpg')).toBeVisible();
    await page.getByRole('button', { name: 'Musik für 300' }).click();
    await expect(page.getByLabel('Frage', { exact: true })).toHaveValue('Welches Lied ist das?');
    await expect(promptMedia.locator('audio')).toBeAttached({ timeout: 30_000 });
    await expect(promptMedia.getByText('hymne.wav')).toBeVisible();

    // Once its files are processed, the quiz can be played.
    await page.getByRole('link', { name: '← Übersicht' }).click();
    const item = page.getByRole('article').filter({ hasText: title });
    await expect(async () => {
      await page.reload();
      await expect(item.getByText('Spielbereit')).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await item.getByRole('button', { name: 'Lobby öffnen' }).click();
    await expect(page).toHaveURL(/\/play\/[A-Z0-9]{6}$/);
    await expect(page.getByRole('button', { name: 'Spiel starten' })).toBeVisible();
  } finally {
    await author.context.close();
  }
});
