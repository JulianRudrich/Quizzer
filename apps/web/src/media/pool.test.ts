import type { Playback } from '@quizzer/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClipTarget } from './clipSync';
import { MediaPool } from './pool';
import { soundSettings } from './settings';

const URL = '/m/clip/main?s=sig';

let pool: MediaPool;

beforeEach(() => {
  pool = new MediaPool(() => Date.now());
  pool.start();
});

afterEach(() => {
  pool.dispose();
  soundSettings.setState({ volume: 0.8, effects: true });
});

function clip(playback: Playback | null = null): ClipTarget {
  return { url: URL, startMs: 0, endMs: 10_000, playback, toleranceMs: 300 };
}

describe('media pool', () => {
  it('unlocks each idle element once with a moment of silence', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play');
    pool.unlock();
    expect(play).toHaveBeenCalledTimes(2);
    const { element } = pool.channel('prompt');
    expect(element.getAttribute('src')).toMatch(/^data:audio\/wav;/);
    // The silence goes again once it has played.
    await vi.waitFor(() => expect(element.getAttribute('src')).toBeNull());

    pool.unlock();
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('leaves an element alone that has a clip', () => {
    const { element, sync } = pool.channel('answer');
    sync.set(clip());
    pool.unlock();
    expect(element.getAttribute('src')).toBe(URL);
  });

  it('remembers a refused clip and plays it on the next click', async () => {
    const play = vi
      .spyOn(HTMLMediaElement.prototype, 'play')
      .mockRejectedValueOnce(new DOMException('no gesture yet', 'NotAllowedError'));
    const now = Date.now();
    pool.channel('prompt').sync.set(
      clip({
        status: 'playing',
        posMs: 0,
        anchorAt: now - 100,
        endsAt: now + 9900,
        ended: false,
      }),
    );
    await vi.waitFor(() => expect(pool.status.getState().blocked).toBe(true));

    pool.unlock();
    expect(pool.status.getState().blocked).toBe(false);
    // Once for the refusal, once again from inside the click.
    expect(
      play.mock.contexts.filter((element) => element === pool.channel('prompt').element),
    ).toHaveLength(2);
  });

  it('reports which clip of a slot can play through', () => {
    const { element, sync } = pool.channel('prompt');
    sync.set(clip());
    expect(pool.status.getState().ready).toEqual({ prompt: null, answer: null });
    element.dispatchEvent(new Event('canplaythrough'));
    expect(pool.status.getState().ready).toEqual({ prompt: URL, answer: null });
    sync.set(null);
    expect(pool.status.getState().ready.prompt).toBeNull();
  });

  it('follows the volume set on this device', () => {
    const { element } = pool.channel('prompt');
    expect(element.volume).toBe(0.8);
    soundSettings.setState({ volume: 0.3 });
    expect(element.volume).toBe(0.3);
    expect(pool.channel('answer').element.volume).toBe(0.3);
  });

  it('silences only this page, and tells the YouTube players', () => {
    const { element } = pool.channel('prompt');
    const heard: number[] = [];
    const stop = pool.onVolume((volume) => heard.push(volume));

    pool.setSilent(true);
    expect(pool.isSilent).toBe(true);
    expect(pool.volume).toBe(0);
    expect(element.volume).toBe(0);
    // Elements made while silent start silent, and the device's setting stays as it was.
    expect(pool.channel('answer').element.volume).toBe(0);
    expect(soundSettings.getState().volume).toBe(0.8);
    soundSettings.setState({ volume: 0.5 });
    expect(element.volume).toBe(0);

    pool.setSilent(false);
    expect(element.volume).toBe(0.5);
    expect(heard).toEqual([0, 0, 0.5]);

    stop();
    pool.setSilent(true);
    expect(heard).toEqual([0, 0, 0.5]);
  });
});
