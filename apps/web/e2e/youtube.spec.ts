import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { png } from './files';
import { person, uniqueName } from './helpers';

const VIDEO = 'abcdefghijk';

/**
 * Stands in for YouTube's IFrame API (the suite does not talk to YouTube): players that start
 * a moment after `playVideo()`, keep time and change state like the real ones.
 */
const FAKE_IFRAME_API = `(() => {
  const STATE = { UNSTARTED: -1, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  class Player {
    constructor(element, options) {
      this.options = options;
      this.state = STATE.UNSTARTED;
      this.time = options.playerVars?.start ?? 0;
      this.since = null;
      this.muted = false;
      this.iframe = document.createElement('iframe');
      this.iframe.dataset.fakeYoutube = options.videoId ?? '';
      element.replaceWith(this.iframe);
      (window.fakeYouTubePlayers ??= []).push(this);
      setTimeout(() => {
        this.options.events?.onReady?.({ target: this });
        if (options.playerVars?.autoplay) this.playVideo();
      }, 50);
    }
    emit(state) {
      this.state = state;
      this.options.events?.onStateChange?.({ data: state, target: this });
    }
    getCurrentTime() {
      return this.since === null ? this.time : this.time + (performance.now() - this.since) / 1000;
    }
    playVideo() {
      if (this.state === STATE.PLAYING || this.state === STATE.BUFFERING) return;
      this.emit(STATE.BUFFERING);
      setTimeout(() => {
        if (this.state !== STATE.BUFFERING) return;
        this.since = performance.now();
        this.emit(STATE.PLAYING);
      }, 120);
    }
    pauseVideo() {
      this.time = this.getCurrentTime();
      this.since = null;
      this.emit(STATE.PAUSED);
    }
    stopVideo() {
      this.time = this.getCurrentTime();
      this.since = null;
      this.emit(STATE.CUED);
    }
    seekTo(seconds) {
      this.time = seconds;
      if (this.since !== null) this.since = performance.now();
      // Like YouTube: a seek starts the video unless it is paused.
      else if (this.state !== STATE.PAUSED) this.playVideo();
    }
    cueVideoById({ videoId, startSeconds = 0 }) {
      this.options.videoId = videoId;
      this.time = startSeconds;
      this.since = null;
      setTimeout(() => this.emit(STATE.CUED), 20);
    }
    getDuration() { return 180; }
    getPlayerState() { return this.state; }
    setVolume() {}
    isMuted() { return this.muted; }
    unMute() { this.muted = false; }
    destroy() { this.iframe.remove(); }
  }
  window.YT = { Player };
  window.onYouTubeIframeAPIReady?.();
})();`;

async function fakeYouTube(context: BrowserContext) {
  await context.route('https://www.youtube.com/iframe_api', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: FAKE_IFRAME_API }),
  );
  await context.route('https://i.ytimg.com/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: png(480, 360) }),
  );
  // The server would ask YouTube's oEmbed whether the video may be embedded.
  await context.route('**/api/media/youtube/inspect', (route) =>
    route.fulfill({ json: { status: 'ok', title: 'Ein Lied', author: 'Die Band' } }),
  );
}

const question = (page: Page) => page.getByRole('dialog', { name: 'Geschichte für 200' });
const cover = (page: Page) => question(page).getByTestId('youtube-cover');

/** Where the page's YouTube player is, in seconds, and when that was measured. */
function playerTime(page: Page) {
  return page.evaluate(() => {
    const players = (window as unknown as { fakeYouTubePlayers: { getCurrentTime(): number }[] })
      .fakeYouTubePlayers;
    return { time: players.at(-1)!.getCurrentTime(), at: Date.now() };
  });
}

test('a YouTube clip plays for everyone and shows its picture only while it plays', async ({
  browser,
}) => {
  test.slow();
  const host = await person(browser, 'Hanna');
  const anna = await person(browser, 'Anna');
  await fakeYouTube(host.context);
  await fakeYouTube(anna.context);

  try {
    const title = uniqueName('YouTube');
    await host.page.getByLabel('Titel des neuen Quiz').fill(title);
    await host.page.getByRole('button', { name: 'Neues Quiz' }).click();
    await expect(host.page.getByRole('textbox', { name: 'Titel des Quiz' })).toHaveValue(title);
    await host.page.getByRole('button', { name: 'Geschichte für 200' }).click();
    await host.page.getByLabel('Frage', { exact: true }).fill('Wer singt das?');
    await host.page.getByLabel('Antwort', { exact: true }).fill('Die Band');

    // The link (with a start time) is checked and becomes the question's clip.
    const promptMedia = host.page.getByRole('group', { name: 'Medien – Frage' });
    const link = promptMedia.getByRole('textbox', { name: 'oder ein YouTube-Video' });
    await link.fill(`https://www.youtube.com/watch?v=${VIDEO}&t=5s`);
    await link.press('Enter');
    await expect(promptMedia.getByText('Ein Lied · Die Band')).toBeVisible();
    await expect(promptMedia.getByRole('textbox', { name: 'Start' })).toHaveValue('0:05');

    // The preview plays in YouTube's player; its position becomes the end of the clip.
    await promptMedia.getByRole('button', { name: /^Vorschau abspielen/ }).click();
    await expect(promptMedia.locator(`iframe[data-fake-youtube="${VIDEO}"]`)).toBeAttached();
    await expect.poll(async () => (await playerTime(host.page)).time).toBeGreaterThan(5.2);
    await promptMedia
      .getByRole('button', { name: 'Aktuelle Position als Ende übernehmen' })
      .click();
    await expect(promptMedia.getByRole('textbox', { name: 'Ende' })).toHaveValue(/^0:0[5-9]/);
    await promptMedia.getByRole('textbox', { name: 'Ende' }).fill('0:30');
    await expect(host.page.getByRole('status')).toHaveText('Gespeichert');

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

    // Covered until it plays: thumbnail and title would give the answer away.
    for (const page of [host.page, anna.page]) {
      await expect(question(page).getByText('YouTube-Clip')).toBeVisible();
      await expect(question(page).locator(`iframe[data-fake-youtube="${VIDEO}"]`)).toBeAttached();
      await expect(cover(page)).toHaveAttribute('data-covered', 'true');
    }
    await expect(question(anna.page).getByText('Bereit', { exact: true })).toBeVisible();
    await expect(question(host.page).getByText('Alle bereit', { exact: true })).toBeVisible();

    await question(host.page).getByRole('button', { name: 'Abspielen' }).click();
    for (const page of [host.page, anna.page]) {
      await expect(question(page).getByText('Läuft', { exact: true })).toBeVisible();
      await expect(cover(page)).toHaveAttribute('data-covered', 'false');
      await expect.poll(async () => (await playerTime(page)).time).toBeGreaterThan(5.3);
    }
    const [first, second] = await Promise.all([playerTime(host.page), playerTime(anna.page)]);
    expect(Math.abs(first.time + (second.at - first.at) / 1000 - second.time)).toBeLessThan(1);

    await question(host.page).getByRole('button', { name: 'Pause' }).click();
    for (const page of [host.page, anna.page]) {
      await expect(question(page).getByText('Pausiert', { exact: true })).toBeVisible();
      await expect(cover(page)).toHaveAttribute('data-covered', 'true');
    }
  } finally {
    await host.context.close();
    await anna.context.close();
  }
});
