import { YT_STATE, type YtNamespace, type YtPlayer, type YtPlayerOptions } from './youtube';

/** Test double for the IFrame API's player: records commands, changes state when told. */
export class FakeYtPlayer implements YtPlayer {
  state: number = YT_STATE.UNSTARTED;
  /** Position in seconds, as `getCurrentTime()` reports it. */
  time = 0;
  duration = 0;
  muted = false;
  volume = 100;
  videoId: string | null;
  destroyed = false;
  /** Commands in order: "cue <id> <s>", "play", "pause", "stop", "seek <s>", "unMute". */
  readonly calls: string[] = [];
  readonly iframe: HTMLIFrameElement;

  constructor(
    readonly element: HTMLElement,
    readonly options: YtPlayerOptions,
  ) {
    this.videoId = options.videoId ?? null;
    // Like the real one: the element makes way for the player's iframe.
    this.iframe = document.createElement('iframe');
    element.replaceWith(this.iframe);
  }

  /** The player has loaded and takes commands. */
  ready(): void {
    this.options.events?.onReady?.({ target: this });
  }

  /** YouTube reports a new state. */
  change(state: number): void {
    this.state = state;
    this.options.events?.onStateChange?.({ data: state, target: this });
  }

  /** YouTube reports an error code (e.g. 150: embedding not allowed). */
  fail(code: number): void {
    this.options.events?.onError?.({ data: code, target: this });
  }

  playVideo(): void {
    this.calls.push('play');
  }

  pauseVideo(): void {
    this.calls.push('pause');
  }

  stopVideo(): void {
    this.calls.push('stop');
  }

  seekTo(seconds: number): void {
    this.calls.push(`seek ${seconds}`);
    this.time = seconds;
  }

  cueVideoById({ videoId, startSeconds = 0 }: { videoId: string; startSeconds?: number }): void {
    this.calls.push(`cue ${videoId} ${startSeconds}`);
    this.videoId = videoId;
    this.time = 0;
  }

  getCurrentTime(): number {
    return this.time;
  }

  getDuration(): number {
    return this.duration;
  }

  getPlayerState(): number {
    return this.state;
  }

  setVolume(volume: number): void {
    this.volume = volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  unMute(): void {
    this.calls.push('unMute');
    this.muted = false;
  }

  destroy(): void {
    this.destroyed = true;
    this.iframe.remove();
  }
}

/** A fake IFrame API (put it on `window.YT`) and the players created with it. */
export function fakeYouTube(): { YT: YtNamespace; players: FakeYtPlayer[] } {
  const players: FakeYtPlayer[] = [];
  class Player extends FakeYtPlayer {
    constructor(element: HTMLElement, options: YtPlayerOptions) {
      super(element, options);
      players.push(this);
    }
  }
  return { YT: { Player }, players };
}
