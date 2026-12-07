import { type Playback, playbackPosition } from '@quizzer/engine';

/** What a clip should do, as the server says. */
export interface ClipTarget {
  url: string;
  /** Range of the clip in the file, in ms. */
  startMs: number;
  endMs: number | null;
  /** The server's playback state; null while nobody has played the clip yet. */
  playback: Playback | null;
  /** How far the element may drift from the server's position while playing. */
  toleranceMs: number;
}

export interface ClipSyncOptions {
  /** The server's time in ms (see ServerClock). */
  now: () => number;
  /** play() was refused: the browser wants a click on the page first. */
  onBlocked?: () => void;
  /** The browser can (or can no longer) play the clip through without waiting. */
  onReady?: (ready: boolean) => void;
}

/** The parts of an HTMLMediaElement the sync needs (tests pass a fake). */
export type MediaLike = Pick<
  HTMLMediaElement,
  | 'currentTime'
  | 'paused'
  | 'readyState'
  | 'src'
  | 'play'
  | 'pause'
  | 'load'
  | 'removeAttribute'
  | 'addEventListener'
  | 'removeEventListener'
>;

const HAVE_METADATA = 1;
/** While playing, the drift is checked this often. */
export const CHECK_MS = 1000;
/** A paused element may differ this much from the server's position (rounding of frames). */
const PAUSED_TOLERANCE_MS = 60;

function refusedByBrowser(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotAllowedError';
}

/**
 * Makes a media element follow the server's playback state. While playing, the position at
 * server time t is `posMs + (t − anchorAt)`; the anchor lies slightly in the future, so every
 * browser starts at the same moment. Drift beyond the tolerance is corrected by seeking, also
 * after buffering. At the end of the range the element stops by itself, before the server's
 * next state arrives.
 */
export class ClipSync {
  private target: ClipTarget | null = null;
  private ready = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly element: MediaLike,
    private readonly options: ClipSyncOptions,
  ) {
    element.addEventListener('loadedmetadata', this.apply);
    // After buffering or a seek the element is late: correct it at once.
    element.addEventListener('playing', this.apply);
    element.addEventListener('canplaythrough', this.onCanPlayThrough);
    element.addEventListener('error', this.onError);
  }

  /** The clip being followed. */
  get url(): string | null {
    return this.target?.url ?? null;
  }

  /** Follows a new state from the server; null stops and unloads the element. */
  set(target: ClipTarget | null): void {
    const previous = this.target;
    this.target = target;
    if (!target) {
      this.unload();
      return;
    }
    if (previous?.url !== target.url) {
      this.setReady(false);
      this.element.src = target.url;
    }
    this.apply();
  }

  /** Tries again after a click ("Ton einschalten"): play() now runs inside the gesture. */
  retry(): void {
    this.apply();
  }

  dispose(): void {
    this.set(null);
    this.element.removeEventListener('loadedmetadata', this.apply);
    this.element.removeEventListener('playing', this.apply);
    this.element.removeEventListener('canplaythrough', this.onCanPlayThrough);
    this.element.removeEventListener('error', this.onError);
  }

  private readonly apply = (): void => {
    this.clearTimer();
    const target = this.target;
    if (!target) return;
    const playback = target.playback;
    const now = this.options.now();

    if (playback?.status !== 'playing' || playback.anchorAt === null) {
      this.pause();
      this.seek(playback?.posMs ?? target.startMs, PAUSED_TOLERANCE_MS);
      return;
    }
    if (now < playback.anchorAt) {
      // Wait at the start position for the common start.
      this.pause();
      this.seek(playback.posMs, PAUSED_TOLERANCE_MS);
      this.schedule(playback.anchorAt - now);
      return;
    }
    const position = playbackPosition(playback, now);
    if (playback.endsAt !== null && now >= playback.endsAt) {
      // Over; the server's next state says so as well.
      this.pause();
      this.seek(position, PAUSED_TOLERANCE_MS);
      return;
    }
    this.seek(position, target.toleranceMs);
    if (this.element.paused) {
      this.element.play().catch((error: unknown) => {
        if (refusedByBrowser(error)) this.options.onBlocked?.();
        // Anything else (e.g. the source changed meanwhile) sorts itself out with the next state.
      });
    }
    const untilEnd = playback.endsAt === null ? Infinity : playback.endsAt - now;
    this.schedule(Math.min(CHECK_MS, untilEnd));
  };

  // Only for a clip: a moment of silence that unlocks the element is no reason to report.
  private readonly onCanPlayThrough = () => {
    if (this.target) this.setReady(true);
  };

  private readonly onError = () => this.setReady(false);

  private seek(ms: number, toleranceMs: number): void {
    // Before the metadata is known the position cannot be set; `loadedmetadata` comes back here.
    if (this.element.readyState < HAVE_METADATA) return;
    if (Math.abs(this.element.currentTime * 1000 - ms) > toleranceMs) {
      this.element.currentTime = ms / 1000;
    }
  }

  private pause(): void {
    if (!this.element.paused) this.element.pause();
  }

  private unload(): void {
    this.clearTimer();
    this.setReady(false);
    this.pause();
    if (this.element.src) {
      // Stops the download and frees the decoder.
      this.element.removeAttribute('src');
      this.element.load();
    }
  }

  private setReady(ready: boolean): void {
    if (this.ready === ready) return;
    this.ready = ready;
    this.options.onReady?.(ready);
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(this.apply, Math.max(0, ms));
  }

  private clearTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
