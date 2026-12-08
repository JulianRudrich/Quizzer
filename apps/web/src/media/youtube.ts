/**
 * YouTube clips: the IFrame API, loaded once, and a player that the clip sync drives like a
 * media element. The player comes from youtube-nocookie.com without controls; the page covers
 * it, so nobody clicks it, sees its title or the suggestions at the end.
 */

/** The parts of the IFrame API's player the app uses. */
export interface YtPlayer {
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  cueVideoById(options: { videoId: string; startSeconds?: number }): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  setVolume(volume: number): void;
  isMuted(): boolean;
  unMute(): void;
  destroy(): void;
}

export interface YtPlayerOptions {
  host?: string;
  videoId?: string;
  width?: string | number;
  height?: string | number;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (event: { target: YtPlayer }) => void;
    onStateChange?: (event: { data: number; target: YtPlayer }) => void;
    onError?: (event: { data: number; target: YtPlayer }) => void;
  };
}

export interface YtNamespace {
  Player: new (element: HTMLElement, options: YtPlayerOptions) => YtPlayer;
}

declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const YT_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

export const YOUTUBE_API_URL = 'https://www.youtube.com/iframe_api';
/** No cookies until a video plays, and no personalised suggestions. */
export const YOUTUBE_HOST = 'https://www.youtube-nocookie.com';

let loading: Promise<YtNamespace> | null = null;

/** The IFrame API; loads its script on first use. Rejects if it cannot be loaded (blocker). */
export function loadYouTubeApi(): Promise<YtNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  loading ??= new Promise<YtNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT?.Player) resolve(window.YT);
    };
    const script = document.createElement('script');
    script.src = YOUTUBE_API_URL;
    script.async = true;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('The YouTube player could not be loaded'));
    };
    document.head.append(script);
  });
  return loading;
}

/** Forgets the loaded API (tests). */
export function resetYouTubeApi(): void {
  loading = null;
}

/** What went wrong with a video, from the player's error codes. */
export type YoutubeProblem = 'embedding' | 'notFound' | 'referrer' | 'broken' | 'unavailable';

export function youtubeProblem(code: number): YoutubeProblem {
  if (code === 101 || code === 150) return 'embedding';
  if (code === 100) return 'notFound';
  if (code === 153) return 'referrer';
  return 'broken';
}

/** How the sync names a YouTube clip (instead of a file URL). */
export function youtubeSource(videoId: string): string {
  return `youtube:${videoId}`;
}

function videoIdOf(source: string): string | null {
  const match = /^youtube:([\w-]{11})$/.exec(source);
  return match ? match[1]! : null;
}

/** After `play()`, how long the player may take to start before it counts as blocked. */
export const START_TIMEOUT_MS = 2500;

export interface YouTubeMediaOptions {
  /** 0 to 1, like a media element's volume. */
  volume: number;
  onProblem?: (problem: YoutubeProblem) => void;
  /** The player's state changed (see YT_STATE). */
  onState?: (state: number) => void;
}

/**
 * A YouTube player with the face of a media element, for ClipSync: positions in seconds,
 * `play()` that fails like a browser refusing autoplay (the page then asks for a click), and
 * the events the sync listens to (`loadedmetadata`, `canplaythrough`, `playing`, `error`).
 * A cued video reports the position it is cued at (YouTube says 0 until it plays), and moving
 * it cues it anew instead of seeking, which would start it.
 */
export class YouTubeMedia extends EventTarget {
  private player: YtPlayer | null = null;
  private playerReady = false;
  private state: number = YT_STATE.UNSTARTED;
  private videoId: string | null = null;
  /** The video the player has: the one it was created with or last cued. */
  private loadedId: string | null = null;
  private cuedAt = 0;
  private volumeLevel: number;
  /** Whether the sync last asked it to play (a pause meanwhile is no refusal). */
  private wanted = false;
  private destroyed = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly options: YouTubeMediaOptions,
  ) {
    super();
    this.volumeLevel = options.volume;
  }

  /** Creates the player once the API is there. */
  mount(yt: YtNamespace): void {
    if (this.destroyed || this.player) return;
    const target = document.createElement('div');
    this.host.append(target);
    this.loadedId = this.videoId;
    this.player = new yt.Player(target, {
      host: YOUTUBE_HOST,
      width: '100%',
      height: '100%',
      ...(this.videoId === null ? {} : { videoId: this.videoId }),
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        enablejsapi: 1,
        fs: 0,
        iv_load_policy: 3,
        playsinline: 1,
        rel: 0,
        origin: window.location.origin,
        ...(this.cuedAt > 0 ? { start: Math.floor(this.cuedAt) } : {}),
      },
      events: {
        onReady: () => this.onReady(),
        onStateChange: (event) => this.onStateChange(event.data),
        onError: (event) => this.onError(event.data),
      },
    });
  }

  get src(): string {
    return this.videoId === null ? '' : youtubeSource(this.videoId);
  }

  set src(source: string) {
    const videoId = videoIdOf(source);
    if (videoId === this.videoId) return;
    this.videoId = videoId;
    this.cuedAt = 0;
    // A player that is still loading gets the video once it is ready.
    if (videoId !== null && this.player && this.playerReady) this.cue(this.player, videoId, 0);
  }

  get currentTime(): number {
    if (!this.player || !this.playerReady || this.isCued()) return this.cuedAt;
    return this.player.getCurrentTime();
  }

  set currentTime(seconds: number) {
    const player = this.player;
    if (!player || !this.playerReady || this.videoId === null) {
      this.cuedAt = seconds;
      return;
    }
    // A seek starts the video unless it is paused: elsewhere it is cued at the position.
    if (this.state === YT_STATE.ENDED) {
      // Past the end there is nothing to show; it stays where it ended.
      if (seconds < player.getDuration() - 0.5) this.cue(player, this.videoId, seconds);
    } else if (this.isCued()) {
      this.cue(player, this.videoId, seconds);
    } else {
      player.seekTo(seconds, true);
    }
  }

  get paused(): boolean {
    return this.state !== YT_STATE.PLAYING && this.state !== YT_STATE.BUFFERING;
  }

  /** Like HAVE_ENOUGH_DATA once the player can take commands, else HAVE_NOTHING. */
  get readyState(): number {
    return this.playerReady && this.videoId !== null ? 4 : 0;
  }

  get volume(): number {
    return this.volumeLevel;
  }

  set volume(value: number) {
    this.volumeLevel = value;
    if (this.player && this.playerReady) this.player.setVolume(Math.round(value * 100));
  }

  play(): Promise<void> {
    const player = this.player;
    if (!player || !this.playerReady || this.videoId === null) return Promise.resolve();
    // At the end it stays there: playing again would start from the beginning.
    if (this.state === YT_STATE.ENDED) return Promise.resolve();
    if (player.isMuted()) player.unMute();
    this.wanted = true;
    player.playVideo();
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        const running = !this.paused || this.state === YT_STATE.ENDED;
        const muted = this.player?.isMuted() ?? false;
        if (!this.wanted || this.destroyed || (running && !muted)) resolve();
        else reject(new DOMException('YouTube did not start', 'NotAllowedError'));
      }, START_TIMEOUT_MS);
    });
  }

  pause(): void {
    this.wanted = false;
    if (this.player && this.playerReady && !this.paused) this.player.pauseVideo();
  }

  /** After `removeAttribute('src')`: nothing plays any more. */
  load(): void {
    if (this.player && this.playerReady && this.videoId === null) this.player.stopVideo();
  }

  removeAttribute(name: string): void {
    if (name === 'src') this.videoId = null;
  }

  destroy(): void {
    this.destroyed = true;
    this.player?.destroy();
    this.player = null;
    this.playerReady = false;
  }

  private isCued(): boolean {
    return this.state === YT_STATE.CUED || this.state === YT_STATE.UNSTARTED;
  }

  private cue(player: YtPlayer, videoId: string, seconds: number): void {
    this.loadedId = videoId;
    this.cuedAt = seconds;
    player.cueVideoById({ videoId, startSeconds: seconds });
  }

  private onReady(): void {
    if (this.destroyed || !this.player) return;
    this.playerReady = true;
    this.player.setVolume(Math.round(this.volumeLevel * 100));
    if (this.videoId !== null && this.loadedId !== this.videoId) {
      // The video came after the player was created: cued now, CUED follows.
      this.cue(this.player, this.videoId, this.cuedAt);
      return;
    }
    const state = this.player.getPlayerState();
    this.setState(state === YT_STATE.UNSTARTED && this.videoId !== null ? YT_STATE.CUED : state);
    if (this.videoId !== null) {
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('canplaythrough'));
    }
  }

  private onStateChange(state: number): void {
    if (this.destroyed) return;
    this.setState(state);
    if (state === YT_STATE.PLAYING) this.dispatchEvent(new Event('playing'));
    if (state === YT_STATE.CUED) {
      this.dispatchEvent(new Event('loadedmetadata'));
      this.dispatchEvent(new Event('canplaythrough'));
    }
  }

  private onError(code: number): void {
    if (this.destroyed) return;
    this.dispatchEvent(new Event('error'));
    this.options.onProblem?.(youtubeProblem(code));
  }

  private setState(state: number): void {
    if (this.state === state) return;
    this.state = state;
    this.options.onState?.(state);
  }
}
