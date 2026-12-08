import type { Playback } from '@quizzer/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClipSync, type ClipTarget } from './clipSync';
import { fakeYouTube, type FakeYtPlayer } from './testing';
import {
  loadYouTubeApi,
  resetYouTubeApi,
  START_TIMEOUT_MS,
  YOUTUBE_API_URL,
  YOUTUBE_HOST,
  YouTubeMedia,
  youtubeProblem,
  youtubeSource,
  YT_STATE,
} from './youtube';

const VIDEO = 'abcdefghijk';
const SOURCE = youtubeSource(VIDEO);

afterEach(() => {
  delete window.YT;
  delete window.onYouTubeIframeAPIReady;
  resetYouTubeApi();
  for (const script of document.head.querySelectorAll('script')) script.remove();
  document.body.replaceChildren();
  vi.useRealTimers();
});

const apiScripts = () => document.head.querySelectorAll(`script[src="${YOUTUBE_API_URL}"]`);

describe('loading the IFrame API', () => {
  it('adds the script once and resolves when YouTube calls back', async () => {
    const first = loadYouTubeApi();
    const second = loadYouTubeApi();
    expect(apiScripts()).toHaveLength(1);

    const { YT } = fakeYouTube();
    window.YT = YT;
    window.onYouTubeIframeAPIReady?.();
    await expect(first).resolves.toBe(YT);
    await expect(second).resolves.toBe(YT);
    await expect(loadYouTubeApi()).resolves.toBe(YT);
    expect(apiScripts()).toHaveLength(1);
  });

  it('fails when the script cannot load (a blocker), and tries again next time', async () => {
    const attempt = loadYouTubeApi();
    const script = apiScripts()[0]!;
    script.dispatchEvent(new Event('error'));
    await expect(attempt).rejects.toThrow();
    expect(script.isConnected).toBe(false);

    loadYouTubeApi().catch(() => undefined);
    expect(apiScripts()).toHaveLength(1);
  });
});

describe('YouTube problems', () => {
  it('names what the error codes of the player mean', () => {
    expect(youtubeProblem(101)).toBe('embedding');
    expect(youtubeProblem(150)).toBe('embedding');
    expect(youtubeProblem(100)).toBe('notFound');
    expect(youtubeProblem(153)).toBe('referrer');
    expect(youtubeProblem(5)).toBe('broken');
  });
});

describe('a YouTube player driven by the clip sync', () => {
  const playing = (posMs: number, anchorAt: number, endMs = 15_000): Playback => ({
    status: 'playing',
    posMs,
    anchorAt,
    endsAt: anchorAt + endMs - posMs,
    ended: false,
  });
  const paused = (posMs: number): Playback => ({
    status: 'paused',
    posMs,
    anchorAt: null,
    endsAt: null,
    ended: false,
  });
  const target = (playback: Playback | null): ClipTarget => ({
    url: SOURCE,
    startMs: 5000,
    endMs: 15_000,
    playback,
    toleranceMs: 1000,
  });

  /** A sync on a mounted player that is cued at the clip's start. */
  function setup() {
    vi.useFakeTimers({ now: 1_000_000 });
    const host = document.createElement('div');
    document.body.append(host);
    const onProblem = vi.fn();
    const onBlocked = vi.fn();
    const onReady = vi.fn();
    const media = new YouTubeMedia(host, { volume: 0.5, onProblem });
    const sync = new ClipSync(media, { now: () => Date.now(), onBlocked, onReady });
    sync.set(target(null));
    const youtube = fakeYouTube();
    media.mount(youtube.YT);
    const player: FakeYtPlayer = youtube.players[0]!;
    player.duration = 60;
    player.ready();
    player.change(YT_STATE.CUED);
    return { host, media, sync, player, onProblem, onBlocked, onReady };
  }

  it('creates a player without controls from youtube-nocookie and cues the clip', () => {
    const { host, media, player, onReady } = setup();
    expect(player.options).toMatchObject({ host: YOUTUBE_HOST, videoId: VIDEO });
    expect(player.options.playerVars).toMatchObject({
      autoplay: 0,
      controls: 0,
      disablekb: 1,
      fs: 0,
      rel: 0,
      playsinline: 1,
      origin: window.location.origin,
    });
    expect(host.querySelector('iframe')).toBe(player.iframe);
    expect(player.volume).toBe(50);
    // Cued at the start once (the CUED state that follows does not cue again).
    expect(player.calls).toEqual([`cue ${VIDEO} 5`]);
    expect(media.currentTime).toBe(5);
    expect(onReady).toHaveBeenLastCalledWith(true);

    media.volume = 0.2;
    expect(player.volume).toBe(20);
  });

  it('starts at the common moment, corrects drift and pauses', async () => {
    const { media, sync, player, onBlocked } = setup();
    sync.set(target(playing(5000, Date.now() + 300)));
    expect(player.calls).toEqual([`cue ${VIDEO} 5`]);
    vi.advanceTimersByTime(300);
    expect(player.calls).toEqual([`cue ${VIDEO} 5`, 'play']);
    player.change(YT_STATE.BUFFERING);
    player.time = 5.2;
    player.change(YT_STATE.PLAYING);
    expect(media.paused).toBe(false);

    // Within a second it lets the player be; beyond that it seeks.
    vi.advanceTimersByTime(1000);
    expect(player.calls).not.toContain('seek 6');
    vi.advanceTimersByTime(1000);
    expect(player.calls.at(-1)).toBe('seek 7');

    sync.set(target(paused(7400)));
    expect(player.calls.slice(-2)).toEqual(['pause', 'seek 7.4']);
    player.change(YT_STATE.PAUSED);
    // A pause before YouTube said it started is no refusal.
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS);
    expect(onBlocked).not.toHaveBeenCalled();
  });

  it('asks for a click when YouTube does not start, or only muted', async () => {
    const { sync, player, onBlocked } = setup();
    sync.set(target(playing(5000, Date.now() - 100)));
    expect(player.calls.at(-1)).toBe('play');
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS);
    expect(onBlocked).toHaveBeenCalled();

    // It plays, but YouTube muted it: that is no sound either.
    onBlocked.mockClear();
    player.muted = true;
    player.unMute = () => player.calls.push('unMute');
    sync.retry();
    expect(player.calls.slice(-2)).toEqual(['unMute', 'play']);
    player.change(YT_STATE.PLAYING);
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS);
    expect(onBlocked).toHaveBeenCalled();
  });

  it('stays at the end instead of starting over, and cues again from there', async () => {
    const { media, player } = setup();
    player.change(YT_STATE.ENDED);
    player.time = 60;
    player.calls.length = 0;

    media.currentTime = 61;
    await media.play();
    expect(player.calls).toEqual([]);
    // Seeking would start it: a position before the end is cued.
    media.currentTime = 5;
    expect(player.calls).toEqual([`cue ${VIDEO} 5`]);
  });

  it('cues a video that comes while the player is still loading', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const onReady = vi.fn();
    const media = new YouTubeMedia(document.createElement('div'), { volume: 1 });
    const sync = new ClipSync(media, { now: () => Date.now(), onReady });
    const youtube = fakeYouTube();
    // The API was there already: the player comes before the clip.
    media.mount(youtube.YT);
    const player = youtube.players[0]!;
    expect(player.options.videoId).toBeUndefined();
    sync.set(target(null));
    expect(player.calls).toEqual([]);

    player.ready();
    expect(player.calls).toEqual([`cue ${VIDEO} 0`]);
    player.change(YT_STATE.CUED);
    expect(player.calls).toEqual([`cue ${VIDEO} 0`, `cue ${VIDEO} 5`]);
    expect(onReady).toHaveBeenLastCalledWith(true);
  });

  it('reports what went wrong, cues another video and stops when unloaded', () => {
    const { media, sync, player, onProblem, onReady } = setup();
    player.fail(150);
    expect(onProblem).toHaveBeenCalledWith('embedding');
    expect(onReady).toHaveBeenLastCalledWith(false);

    media.src = youtubeSource('otherVideo1');
    expect(player.calls.at(-1)).toBe('cue otherVideo1 0');
    expect(media.src).toBe('youtube:otherVideo1');

    sync.set(null);
    expect(player.calls.at(-1)).toBe('stop');
    expect(media.src).toBe('');
    media.destroy();
    expect(player.destroyed).toBe(true);
  });
});
