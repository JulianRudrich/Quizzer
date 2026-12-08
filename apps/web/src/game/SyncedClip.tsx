import { type Playback, playbackPosition, type ViewClip } from '@quizzer/engine';
import type { MediaSlot } from '@quizzer/shared';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { useStore } from 'zustand';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { ClipSync } from '../media/clipSync';
import {
  loadYouTubeApi,
  YouTubeMedia,
  type YoutubeProblem,
  YT_STATE,
  youtubeSource,
} from '../media/youtube';
import { useBusy, useGame, useGameState, useServerNow, useView } from './context';
import styles from './SyncedClip.module.css';

const t = de.game.question;

export type FileClip = Extract<ViewClip, { url: string }>;
type YoutubeClip = Extract<ViewClip, { kind: 'youtube' }>;

/** Whether a clip is only heard: an audio file, or a video whose picture stays hidden. */
function soundOnly(clip: ViewClip): boolean {
  return clip.kind === 'audio' || clip.hideVideo;
}

/** The kind of clip with its icon, e.g. "♪ Audio-Clip"; sound-only videos count as audio. */
export function ClipName({ clip }: { clip: ViewClip }) {
  const name =
    clip.kind === 'youtube' ? t.clipYoutube : soundOnly(clip) ? t.clipAudio : t.clipVideo;
  return (
    <span className={styles.clipName}>
      <span className={styles.icon} aria-hidden="true">
        {soundOnly(clip) ? '♪' : '▶'}
      </span>
      {name}
    </span>
  );
}

/**
 * Allowed drift before seeking: skipping video frames costs more than skipping audio, and a
 * YouTube player takes a moment for every seek.
 */
const TOLERANCE_MS = { audio: 300, video: 500, youtube: 1000 };

/** "1:05" */
function clock(ms: number, round: (n: number) => number = Math.floor): string {
  const seconds = Math.max(0, round(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

type ClipState = keyof typeof t.clipState;

function clipState(clip: ViewClip, playback: Playback | null, ready: boolean): ClipState {
  if (playback?.status === 'playing') return 'playing';
  if (playback?.ended) return 'ended';
  if (playback && playback.posMs !== clip.startMs) return 'paused';
  return ready ? 'ready' : 'loading';
}

/** Changes whenever the server moves the clip (play, pause, seek). */
function playbackKey(playback: Playback | null): string {
  return playback ? `${playback.status}:${playback.posMs}:${playback.anchorAt}` : '';
}

/**
 * A clip that plays for everyone at the same moment, following the server's playback state.
 * Hosts control it and see who has loaded it; players report when their browser has.
 */
export function SyncedClip({
  slot,
  clip,
  playback,
}: {
  slot: MediaSlot;
  clip: ViewClip;
  playback: Playback | null;
}) {
  return clip.kind === 'youtube' ? (
    <YouTubeClip key={clip.videoId} slot={slot} clip={clip} playback={playback} />
  ) : (
    <PooledClip slot={slot} clip={clip} playback={playback} />
  );
}

/** Audio and video files: the slot's element from the page's pool. */
function PooledClip({
  slot,
  clip,
  playback,
}: {
  slot: MediaSlot;
  clip: FileClip;
  playback: Playback | null;
}) {
  const { pool } = useGame();
  const ready = useStore(pool.status, (status) => status.ready[slot] === clip.url);
  const screen = useRef<HTMLDivElement>(null);
  const showVideo = clip.kind === 'video' && !clip.hideVideo;
  const poster = clip.kind === 'video' ? clip.posterUrl : null;

  // The element lives in the pool (unlocked once, kept for every clip); here it is shown.
  useEffect(() => {
    const { element, sync } = pool.channel(slot);
    screen.current?.append(element);
    return () => {
      sync.set(null);
      element.remove();
    };
  }, [pool, slot]);

  useEffect(() => {
    const { element } = pool.channel(slot);
    element.className = styles.video ?? '';
    element.hidden = !showVideo;
    if (poster) element.poster = poster;
    else element.removeAttribute('poster');
  }, [pool, slot, showVideo, poster]);

  useEffect(() => {
    pool.channel(slot).sync.set({
      url: clip.url,
      startMs: clip.startMs,
      endMs: clip.endMs,
      playback,
      toleranceMs: TOLERANCE_MS[clip.kind],
    });
  }, [pool, slot, clip, playback]);

  return (
    <ClipConsole slot={slot} clip={clip} playback={playback} ready={ready} picture={showVideo}>
      <div ref={screen} className={cx(styles.screen, showVideo && styles.shown)} />
    </ClipConsole>
  );
}

/**
 * YouTube: a player of its own (an iframe cannot move without loading anew), driven by the
 * same sync. A cover hides it until it plays, and all along for sound-only clips: its title
 * and thumbnail would give the answer away. Nobody can click it either.
 */
function YouTubeClip({
  slot,
  clip,
  playback,
}: {
  slot: MediaSlot;
  clip: YoutubeClip;
  playback: Playback | null;
}) {
  const { pool } = useGame();
  const source = youtubeSource(clip.videoId);
  const ready = useStore(pool.status, (status) => status.ready[slot] === source);
  const host = useRef<HTMLDivElement>(null);
  const [sync, setSync] = useState<ClipSync | null>(null);
  const [problem, setProblem] = useState<YoutubeProblem | null>(null);
  // Whether the picture may show: once it plays, until it pauses or ends. Buffering at the
  // start would show the thumbnail; buffering later keeps the last frame.
  const [showing, setShowing] = useState(false);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let gone = false;
    const media = new YouTubeMedia(element, {
      volume: pool.volume,
      onProblem: setProblem,
      onState: (state) => {
        if (state === YT_STATE.PLAYING) setShowing(true);
        else if (state !== YT_STATE.BUFFERING) setShowing(false);
      },
    });
    const clipSync = new ClipSync(media, {
      now: pool.now,
      onBlocked: () => pool.block(),
      onReady: (value) => pool.setReady(slot, value ? source : null),
    });
    const detach = pool.attach(clipSync);
    const unsubscribe = pool.onVolume((volume) => {
      media.volume = volume;
    });
    loadYouTubeApi().then(
      (yt) => {
        if (!gone) media.mount(yt);
      },
      () => {
        if (!gone) setProblem('unavailable');
      },
    );
    setSync(clipSync);
    return () => {
      gone = true;
      unsubscribe();
      detach();
      clipSync.dispose();
      media.destroy();
      setSync(null);
    };
  }, [pool, slot, source]);

  useEffect(() => {
    sync?.set({
      url: source,
      startMs: clip.startMs,
      endMs: clip.endMs,
      playback,
      toleranceMs: TOLERANCE_MS.youtube,
    });
  }, [sync, source, clip.startMs, clip.endMs, playback]);

  const covered = clip.hideVideo || !showing || problem !== null;
  return (
    <ClipConsole
      slot={slot}
      clip={clip}
      playback={playback}
      ready={ready && problem === null}
      problem={problem}
      picture={!clip.hideVideo}
    >
      <div
        className={cx(
          styles.youtube,
          clip.hideVideo && styles.youtubeSound,
          problem !== null && styles.broken,
        )}
      >
        <div ref={host} className={styles.youtubePlayer} />
        <div
          className={cx(styles.youtubeCover, !covered && styles.lifted)}
          data-testid="youtube-cover"
          data-covered={covered}
          aria-hidden="true"
        >
          <span className={styles.youtubeMark}>
            {clip.hideVideo ? (
              <svg viewBox="0 0 24 24">
                <path d="M13 4h6v4h-4v8.5a3.5 3.5 0 1 1-2-3.16z" />
              </svg>
            ) : (
              <svg className={styles.play} viewBox="0 0 24 24">
                <path d="M8 5.2v13.6L19 12z" />
              </svg>
            )}
          </span>
        </div>
      </div>
    </ClipConsole>
  );
}

/** The console around a clip: its kind, state, position and, for hosts, the controls. */
function ClipConsole({
  slot,
  clip,
  playback,
  ready,
  problem = null,
  picture,
  children,
}: {
  slot: MediaSlot;
  clip: ViewClip;
  playback: Playback | null;
  ready: boolean;
  problem?: YoutubeProblem | null;
  /** Whether it shows a picture (the console may then grow, see `--clip-width`). */
  picture: boolean;
  /** The picture, if any. */
  children: ReactNode;
}) {
  const { session } = useGame();
  const view = useView();
  const joins = useGameState((state) => state.joins);

  // Players tell the host when their browser can play the clip (again after a rejoin: the
  // server forgets it on disconnect).
  const role = view.role;
  const openedAt = view.question?.openedAt;
  const reported = useRef<number | null>(null);
  useEffect(() => {
    if (role !== 'player' || openedAt === undefined) return;
    if (ready) {
      session.report({ type: 'mediaReady', openedAt, slot, ready: true });
      reported.current = openedAt;
    } else if (reported.current === openedAt) {
      session.report({ type: 'mediaReady', openedAt, slot, ready: false });
      reported.current = null;
    }
  }, [session, role, openedAt, slot, ready, joins]);

  const state = clipState(clip, playback, ready);
  const playing = state === 'playing';
  const now = useServerNow(playing, 250);
  const position = playback ? playbackPosition(playback, now) : clip.startMs;
  const length = clip.endMs === null ? null : clip.endMs - clip.startMs;
  const elapsed = Math.min(Math.max(0, position - clip.startMs), length ?? Infinity);
  const host = role === 'host';

  return (
    <div
      className={cx(styles.clip, playing && styles.live, picture && styles.picture)}
      data-clip={slot}
    >
      {children}
      <div className={styles.head}>
        <ClipName clip={clip} />
        {playing && soundOnly(clip) && (
          <span className={styles.wave} aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
        )}
        {host && <Readiness slot={slot} />}
        <span className={styles.state} data-state={problem ? 'problem' : state}>
          {problem ? t.clipProblem : t.clipState[state]}
        </span>
      </div>
      {problem && (
        <p className={styles.problem} role="alert">
          {t.youtubeProblems[problem]}
        </p>
      )}
      <div className={styles.transport}>
        {host && <HostButtons slot={slot} playing={playing} />}
        {host && length !== null ? (
          <SeekBar
            slot={slot}
            startMs={clip.startMs}
            value={elapsed}
            length={length}
            moved={playbackKey(playback)}
          />
        ) : (
          <>
            <div
              className={styles.track}
              role="progressbar"
              aria-label={t.clipPosition}
              aria-valuemin={0}
              aria-valuemax={length === null ? undefined : Math.round(length / 1000)}
              aria-valuenow={Math.floor(elapsed / 1000)}
              aria-valuetext={clock(elapsed)}
            >
              <div
                className={styles.fill}
                style={{ width: length ? `${(elapsed / length) * 100}%` : '0%' }}
              />
            </div>
            <Time elapsed={elapsed} length={length} />
          </>
        )}
      </div>
    </div>
  );
}

function Time({ elapsed, length }: { elapsed: number; length: number | null }) {
  return (
    <span className={styles.time}>
      {clock(elapsed)}
      {length !== null && <span className={styles.length}> / {clock(length, Math.round)}</span>}
    </span>
  );
}

/** The host's position slider: seeks for everyone once the handle is let go. */
function SeekBar({
  slot,
  startMs,
  value,
  length,
  moved,
}: {
  slot: MediaSlot;
  startMs: number;
  value: number;
  length: number;
  /** See `playbackKey`. */
  moved: string;
}) {
  const { session } = useGame();
  const busy = useBusy();
  // While dragging (`moved` null), and after letting go until the server has moved the clip.
  const [draft, setDraft] = useState<{ value: number; moved: string | null } | null>(null);
  const shown = draft && (draft.moved === null || draft.moved === moved) ? draft.value : value;
  const input = useRef<HTMLInputElement>(null);

  // The native change event comes once the handle is let go (React's onChange on every step).
  const commit = useEffectEvent(() => {
    const element = input.current;
    if (!element) return;
    const target = Number(element.value);
    setDraft({ value: target, moved });
    void session
      .send({ type: 'media', slot, action: 'seek', posMs: startMs + target })
      .then((ok) => ok || setDraft(null));
  });
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    const onChange = () => commit();
    element.addEventListener('change', onChange);
    return () => element.removeEventListener('change', onChange);
  }, []);

  return (
    <>
      <input
        ref={input}
        className={styles.seek}
        type="range"
        min={0}
        max={length}
        step={100}
        value={shown}
        disabled={busy}
        aria-label={t.clipPosition}
        aria-valuetext={clock(shown)}
        style={{ '--fill': `${(shown / Math.max(1, length)) * 100}%` } as CSSProperties}
        onChange={(event) => {
          const next = Number(event.target.value);
          // The change event of letting go may come after the commit: that draft stays.
          setDraft((current) =>
            current?.moved != null && current.value === next
              ? current
              : { value: next, moved: null },
          );
        }}
      />
      <Time elapsed={shown} length={length} />
    </>
  );
}

function HostButtons({ slot, playing }: { slot: MediaSlot; playing: boolean }) {
  const { session } = useGame();
  const busy = useBusy();
  const control = (action: 'play' | 'pause' | 'restart') =>
    void session.send({ type: 'media', slot, action });
  return (
    <>
      <button
        type="button"
        className={cx(styles.round, styles.main)}
        disabled={busy}
        onClick={() => control(playing ? 'pause' : 'play')}
        aria-label={playing ? t.pause : t.play}
        title={playing ? t.pause : t.play}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {playing ? (
            <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
          ) : (
            <path d="M8 5.2v13.6L19 12z" />
          )}
        </svg>
      </button>
      <button
        type="button"
        className={styles.round}
        disabled={busy}
        onClick={() => control('restart')}
        aria-label={t.restart}
        title={t.restart}
      >
        <svg className={styles.stroke} viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5.5 9.5A7 7 0 1 1 5 13.5" />
          <path d="M5 4.5v5h5" />
        </svg>
      </button>
    </>
  );
}

/** For hosts: how many of the players online can play the clip without waiting. */
function Readiness({ slot }: { slot: MediaSlot }) {
  const view = useView();
  const ready = view.role === 'host' ? (view.question?.ready[slot] ?? []) : [];
  const online = view.players.filter((player) => player.presence === 'online');
  const missing = online.filter((player) => !ready.includes(player.id));
  if (online.length === 0) return null;
  return (
    <span
      className={cx(styles.ready, missing.length === 0 && styles.allReady)}
      title={
        missing.length > 0
          ? t.stillLoading(missing.map((player) => player.name).join(', '))
          : undefined
      }
    >
      {missing.length === 0
        ? t.allReady
        : t.readyCount(online.length - missing.length, online.length)}
    </span>
  );
}
