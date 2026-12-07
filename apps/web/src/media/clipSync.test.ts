import type { Playback } from '@quizzer/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_MS, ClipSync, type ClipTarget } from './clipSync';

/** Stands in for a media element: plays when told, the test moves its position. */
class FakeMedia {
  currentTime = 0;
  paused = true;
  readyState = 0;
  src = '';
  refuse: string | null = null;
  readonly calls: string[] = [];
  private readonly listeners = new Map<string, Set<() => void>>();

  play(): Promise<void> {
    this.calls.push('play');
    if (this.refuse) return Promise.reject(new DOMException('refused', this.refuse));
    this.paused = false;
    return Promise.resolve();
  }

  pause(): void {
    this.calls.push('pause');
    this.paused = true;
  }

  load(): void {
    this.calls.push('load');
  }

  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }

  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  /** Metadata loaded: the position can be set. */
  loaded(): void {
    this.readyState = 1;
    this.emit('loadedmetadata');
  }
}

const URL = '/m/clip/main?s=sig';
const START = 1_000_000;

let media: FakeMedia;
let sync: ClipSync;
let blocked: number;
let ready: boolean[];

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  media = new FakeMedia();
  blocked = 0;
  ready = [];
  sync = new ClipSync(media as unknown as HTMLMediaElement, {
    now: () => Date.now(),
    onBlocked: () => blocked++,
    onReady: (value) => ready.push(value),
  });
});

afterEach(() => {
  sync.dispose();
  vi.useRealTimers();
});

function playing(posMs: number, anchorAt: number, endsAt: number | null): Playback {
  return { status: 'playing', posMs, anchorAt, endsAt, ended: false };
}

const clip = (playback: Playback | null): ClipTarget => ({
  url: URL,
  startMs: 1000,
  endMs: 6000,
  playback,
  toleranceMs: 300,
});

/** Lets time pass; a playing element moves on by the same amount. */
async function pass(ms: number) {
  if (!media.paused) media.currentTime += ms / 1000;
  await vi.advanceTimersByTimeAsync(ms);
}

describe('clip sync', () => {
  it('loads the clip and waits at its start until a host plays it', () => {
    sync.set(clip(null));
    expect(media.src).toBe(URL);
    expect(media.currentTime).toBe(0);
    media.loaded();
    expect(media.currentTime).toBe(1);
    expect(media.paused).toBe(true);
  });

  it('starts together with everyone at the anchor and stops at the end by itself', async () => {
    sync.set(clip(null));
    media.loaded();
    sync.set(clip(playing(1000, START + 300, START + 300 + 5000)));
    expect(media.paused).toBe(true);
    await pass(299);
    expect(media.paused).toBe(true);
    await pass(1);
    expect(media.calls).toContain('play');
    expect(media.paused).toBe(false);
    expect(media.currentTime).toBe(1);

    await pass(5000);
    expect(media.paused).toBe(true);
    expect(media.currentTime).toBeCloseTo(6, 3);
  });

  it('joins a clip that is already playing at the current position', () => {
    sync.set(clip(playing(1000, START - 2500, START + 2500)));
    media.loaded();
    expect(media.currentTime).toBe(3.5);
    expect(media.paused).toBe(false);
  });

  it('corrects drift beyond the tolerance, also after buffering', async () => {
    media.loaded();
    sync.set(clip(playing(1000, START, START + 5000)));
    // Small differences are left alone …
    media.currentTime -= 0.2;
    await pass(CHECK_MS);
    expect(media.currentTime).toBeCloseTo(1.8, 3);
    // … larger ones are corrected at the next check.
    media.currentTime -= 0.5;
    await pass(CHECK_MS);
    expect(media.currentTime).toBeCloseTo(3, 3);
    // The element stalled for a while and plays again: at once to the right position.
    media.currentTime = 2;
    vi.setSystemTime(START + 3500);
    media.emit('playing');
    expect(media.currentTime).toBeCloseTo(4.5, 3);
  });

  it('pauses where the server paused', () => {
    media.loaded();
    sync.set(clip(playing(1000, START, START + 5000)));
    expect(media.paused).toBe(false);
    sync.set(clip({ status: 'paused', posMs: 3200, anchorAt: null, endsAt: null, ended: false }));
    expect(media.paused).toBe(true);
    expect(media.currentTime).toBe(3.2);
  });

  it('reports refused playback and tries again after a click', async () => {
    media.loaded();
    media.refuse = 'NotAllowedError';
    sync.set(clip(playing(1000, START, START + 5000)));
    await vi.advanceTimersByTimeAsync(0);
    expect(blocked).toBe(1);
    expect(media.paused).toBe(true);

    media.refuse = null;
    sync.retry();
    expect(media.paused).toBe(false);
    // Other failures (e.g. an interrupted load) are no reason to ask for a click.
    media.pause();
    media.refuse = 'AbortError';
    await pass(CHECK_MS);
    expect(blocked).toBe(1);
  });

  it('reports when the clip can play through, and unloads it when the question closes', () => {
    sync.set(clip(null));
    media.emit('canplaythrough');
    media.emit('canplaythrough');
    expect(ready).toEqual([true]);
    sync.set(null);
    expect(ready).toEqual([true, false]);
    expect(media.src).toBe('');
    expect(media.calls.at(-1)).toBe('load');
  });

  it('ignores a moment of silence played to unlock the element', () => {
    media.emit('canplaythrough');
    expect(ready).toEqual([]);
  });

  it('starts over with another clip', () => {
    sync.set(clip(null));
    media.emit('canplaythrough');
    sync.set({ ...clip(null), url: '/m/other/main?s=sig' });
    expect(media.src).toBe('/m/other/main?s=sig');
    expect(ready).toEqual([true, false]);
  });
});
