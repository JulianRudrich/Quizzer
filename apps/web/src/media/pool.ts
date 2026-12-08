import type { MediaSlot } from '@quizzer/shared';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { ClipSync } from './clipSync';
import { SoundEffects } from './effects';
import { soundSettings } from './settings';

/** An empty WAV file: playing it during a click unlocks an element for later playback. */
const SILENCE =
  'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';

export interface PoolStatus {
  /** The browser refused to play: a click on "Ton einschalten" is needed. */
  blocked: boolean;
  /** Per slot: the URL of the clip that can play through, if any. */
  ready: Record<MediaSlot, string | null>;
}

interface Channel {
  element: HTMLVideoElement;
  sync: ClipSync;
}

/**
 * The game page's two players, one per slot (question and answer). They live as long as the
 * page, so that a click once unlocks them for every later clip (Safari and iOS allow
 * playback only on elements that were started from a gesture before). A `<video>` element
 * plays audio files too.
 */
export class MediaPool {
  readonly status: StoreApi<PoolStatus> = createStore<PoolStatus>(() => ({
    blocked: false,
    ready: { prompt: null, answer: null },
  }));
  readonly effects = new SoundEffects();
  private readonly channels = new Map<MediaSlot, Channel>();
  /** Syncs of players outside the pool (YouTube): "Ton einschalten" retries them too. */
  private readonly attached = new Set<ClipSync>();
  private readonly unlocked = new WeakSet<HTMLMediaElement>();
  private readonly volumeListeners = new Set<(volume: number) => void>();
  private silent = false;
  private unsubscribe: (() => void) | null = null;

  /** `now`: the server's time in ms, the clock of every clip. */
  constructor(readonly now: () => number) {}

  /** Follows the volume setting; `start` and `dispose` may alternate (React StrictMode). */
  start(): void {
    this.unsubscribe ??= soundSettings.subscribe(() => this.applyVolume());
  }

  /** How loud clips and effects play here: the device's setting, or nothing while silent. */
  get volume(): number {
    return this.silent ? 0 : soundSettings.getState().volume;
  }

  get isSilent(): boolean {
    return this.silent;
  }

  /**
   * Silences this page only (a presentation whose audience hears the clips in their own
   * browsers); the device's stored setting stays as it is. Clips go on playing, without sound.
   */
  setSilent(silent: boolean): void {
    if (this.silent === silent) return;
    this.silent = silent;
    this.applyVolume();
  }

  /** Players outside the pool (YouTube) follow the volume; returns how to stop. */
  onVolume(listener: (volume: number) => void): () => void {
    this.volumeListeners.add(listener);
    return () => this.volumeListeners.delete(listener);
  }

  /** The element of a slot and the sync that drives it. */
  channel(slot: MediaSlot): Channel {
    const existing = this.channels.get(slot);
    if (existing) return existing;
    const element = this.createElement();
    const sync = new ClipSync(element, {
      now: this.now,
      onBlocked: () => this.status.setState({ blocked: true }),
      onReady: (ready) =>
        this.status.setState((state) => ({
          ready: { ...state.ready, [slot]: ready ? sync.url : null },
        })),
    });
    const channel = { element, sync };
    this.channels.set(slot, channel);
    return channel;
  }

  /**
   * Runs on every click or key press on the game page: starts the sound effects, unlocks idle
   * elements with a moment of silence and plays what the browser refused before.
   */
  unlock(): void {
    if (this.status.getState().blocked) this.resume();
    else this.effects.unlock();
    for (const slot of ['prompt', 'answer'] as const) {
      const { element } = this.channel(slot);
      if (this.unlocked.has(element) || element.getAttribute('src')) continue;
      this.unlocked.add(element);
      element.src = SILENCE;
      element
        .play()
        .catch(() => this.unlocked.delete(element))
        .finally(() => {
          // A clip may have been loaded meanwhile; only the silence goes.
          if (element.getAttribute('src') === SILENCE) {
            element.pause();
            element.removeAttribute('src');
            element.load();
          }
        });
    }
  }

  /** "Ton einschalten": plays what should be playing, from inside the click. */
  resume(): void {
    this.status.setState({ blocked: false });
    this.effects.unlock();
    for (const { sync } of this.channels.values()) sync.retry();
    for (const sync of this.attached) sync.retry();
  }

  /** A player outside the pool joins its sound handling; returns how it leaves again. */
  attach(sync: ClipSync): () => void {
    this.attached.add(sync);
    return () => this.attached.delete(sync);
  }

  /** The browser refused to play: the page asks for a click. */
  block(): void {
    this.status.setState({ blocked: true });
  }

  /** Which clip of a slot can play without waiting (players outside the pool report here). */
  setReady(slot: MediaSlot, source: string | null): void {
    this.status.setState((state) =>
      state.ready[slot] === source ? state : { ready: { ...state.ready, [slot]: source } },
    );
  }

  /** Stops everything; channels are created anew when needed again. */
  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    for (const { element, sync } of this.channels.values()) {
      sync.dispose();
      element.remove();
    }
    this.channels.clear();
    this.effects.close();
  }

  private applyVolume(): void {
    const volume = this.volume;
    for (const { element } of this.channels.values()) element.volume = volume;
    for (const listener of this.volumeListeners) listener(volume);
  }

  private createElement(): HTMLVideoElement {
    const element = document.createElement('video');
    element.preload = 'auto';
    element.playsInline = true;
    element.volume = this.volume;
    return element;
  }
}
