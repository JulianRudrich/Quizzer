import {
  parseYoutubeLink,
  QuizClip,
  type YoutubeInspectResponse,
  youtubeWatchUrl,
} from '@quizzer/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react';
import { youtubeInspectQuery } from '../../api/media';
import { Button, buttonClass } from '../../components/Button';
import { Checkbox } from '../../components/Field';
import { de } from '../../i18n/de';
import { cx } from '../../lib/cx';
import {
  loadYouTubeApi,
  YOUTUBE_HOST,
  type YoutubeProblem,
  type YtPlayer,
  YT_STATE,
  youtubeProblem,
} from '../../media/youtube';
import { TimeField, withRange } from './ClipRange';
import styles from './MediaSlots.module.css';

const t = de.editor.media;

type YoutubeClip = Extract<QuizClip, { kind: 'youtube' }>;

type LinkState = { status: 'idle' } | { status: 'checking' } | { status: 'error'; message: string };

export interface YoutubeLinkAdder {
  state: LinkState;
  /** Checks a link and adds the video; false if it is no link or YouTube refuses it. */
  add: (text: string) => Promise<boolean>;
  dismiss: () => void;
}

/**
 * Adds a YouTube video from a link: the server asks YouTube first whether it may be embedded
 * at all. When YouTube cannot be asked, the video is added anyway (the preview will tell).
 */
export function useYoutubeLink(onAdd: (clip: YoutubeClip) => void): YoutubeLinkAdder {
  const queryClient = useQueryClient();
  const [state, setState] = useState<LinkState>({ status: 'idle' });
  const add = async (text: string) => {
    const link = parseYoutubeLink(text);
    if (!link) {
      setState({ status: 'error', message: t.youtubeInvalid });
      return false;
    }
    setState({ status: 'checking' });
    let result: YoutubeInspectResponse;
    try {
      result = await queryClient.fetchQuery(youtubeInspectQuery(link.videoId));
    } catch {
      result = { status: 'unknown' };
    }
    if (result.status === 'notEmbeddable' || result.status === 'notFound') {
      setState({ status: 'error', message: t.youtubeRefused[result.status] });
      return false;
    }
    setState({ status: 'idle' });
    onAdd({
      kind: 'youtube',
      videoId: link.videoId,
      hideVideo: false,
      ...(link.startMs === undefined ? {} : { startMs: link.startMs }),
    });
    return true;
  };
  return { state, add, dismiss: () => setState({ status: 'idle' }) };
}

/** First link of a drop (text/uri-list may hold comments and several links). */
export function droppedLink(data: DataTransfer): string | null {
  const list = data
    .getData('text/uri-list')
    .split(/\r?\n/)
    .find((line) => line.trim() !== '' && !line.startsWith('#'));
  const text = list ?? data.getData('text/plain');
  return text.trim() === '' ? null : text.trim();
}

/** "oder ein YouTube-Video": a link pasted here is added at once. */
export function YoutubeLinkField({ link }: { link: YoutubeLinkAdder }) {
  const id = useId();
  const [text, setText] = useState('');
  const checking = link.state.status === 'checking';
  const submit = (value: string) => {
    if (value.trim() === '' || checking) return;
    void link.add(value).then((added) => {
      if (added) setText('');
    });
  };
  return (
    <div className={styles.link}>
      <label htmlFor={id} className={styles.linkLabel}>
        <YoutubeGlyph />
        {t.youtubeLabel}
      </label>
      <div className={styles.linkRow}>
        <input
          id={id}
          className={styles.linkInput}
          value={text}
          placeholder={t.youtubePlaceholder}
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          readOnly={checking}
          aria-invalid={link.state.status === 'error'}
          onChange={(event) => {
            setText(event.target.value);
            if (link.state.status === 'error') link.dismiss();
          }}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData('text');
            if (text.trim() !== '' || !parseYoutubeLink(pasted)) return;
            event.preventDefault();
            setText(pasted.trim());
            submit(pasted);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            submit(text);
          }}
        />
        <Button
          variant="ghost"
          size="sm"
          disabled={checking || text.trim() === ''}
          onClick={() => submit(text)}
        >
          {checking ? t.youtubeChecking : t.youtubeAdd}
        </Button>
      </div>
      {link.state.status === 'error' && (
        <p className={styles.error} role="alert">
          {link.state.message}
        </p>
      )}
    </div>
  );
}

function YoutubeGlyph() {
  return (
    <svg className={styles.ytGlyph} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="2" y="5" width="20" height="14" rx="4.5" />
      <path className={styles.ytGlyphPlay} d="M10 9.2v5.6l4.8-2.8z" />
    </svg>
  );
}

/** A YouTube clip in the editor: title, preview with YouTube's own controls, range, sound only. */
export function YoutubeItem({
  clip,
  onChange,
  onRemove,
}: {
  clip: YoutubeClip;
  onChange: (clip: QuizClip) => void;
  onRemove: () => void;
}) {
  // Title and channel, or why YouTube will not play it (it may have changed since it was added).
  const { data: inspection } = useQuery(youtubeInspectQuery(clip.videoId));
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YtPlayer | null>(null);
  const [ready, setReady] = useState(false);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [problem, setProblem] = useState<YoutubeProblem | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const start = clip.startMs ?? 0;
  const startSeconds = useEffectEvent(() => Math.floor(start / 1000));

  // The player is created on request: until then the page does not talk to YouTube.
  useEffect(() => {
    const element = host.current;
    if (!open || !element) return;
    let gone = false;
    let created: YtPlayer | null = null;
    const learnDuration = () => {
      const seconds = created?.getDuration() ?? 0;
      if (seconds > 0) setDurationMs(Math.round(seconds * 1000));
    };
    loadYouTubeApi().then(
      (yt) => {
        if (gone) return;
        const target = document.createElement('div');
        element.append(target);
        created = new yt.Player(target, {
          host: YOUTUBE_HOST,
          videoId: clip.videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 1,
            playsinline: 1,
            rel: 0,
            iv_load_policy: 3,
            origin: window.location.origin,
            start: startSeconds(),
          },
          events: {
            onReady: () => {
              if (gone) return;
              player.current = created;
              setReady(true);
              learnDuration();
            },
            onStateChange: (event) => {
              learnDuration();
              if (event.data === YT_STATE.PAUSED || event.data === YT_STATE.ENDED) {
                setPreviewing(false);
              }
            },
            onError: (event) => setProblem(youtubeProblem(event.data)),
          },
        });
      },
      () => {
        if (!gone) setProblem('unavailable');
      },
    );
    return () => {
      gone = true;
      created?.destroy();
      player.current = null;
      setReady(false);
    };
  }, [open, clip.videoId]);

  // While the range plays, it stops at the end.
  useEffect(() => {
    const end = clip.endMs;
    if (!previewing || end === undefined) return;
    const timer = setInterval(() => {
      const current = player.current;
      if (current && current.getCurrentTime() * 1000 >= end) {
        current.pauseVideo();
        setPreviewing(false);
      }
    }, 200);
    return () => clearInterval(timer);
  }, [previewing, clip.endMs]);

  const commit = (next: YoutubeClip) => {
    if (QuizClip.safeParse(next).success) onChange(next);
  };
  const checkStart = (ms: number | undefined) => {
    const value = ms ?? 0;
    if (clip.endMs !== undefined && value >= clip.endMs) return t.endBeforeStart;
    if (durationMs !== null && value >= durationMs) return t.startAfterVideo;
    return null;
  };
  const checkEnd = (ms: number | undefined) =>
    ms !== undefined && ms <= start ? t.endBeforeStart : null;
  const take = (which: 'start' | 'end') => {
    const current = player.current;
    if (!current) return;
    const ms = Math.round(current.getCurrentTime() * 1000);
    if (which === 'start' && checkStart(ms) === null) commit(withRange(clip, ms, clip.endMs));
    if (which === 'end' && checkEnd(ms) === null) commit(withRange(clip, clip.startMs, ms));
  };
  const togglePreview = () => {
    const current = player.current;
    if (!current) return;
    if (previewing) {
      current.pauseVideo();
      setPreviewing(false);
      return;
    }
    current.seekTo(start / 1000, true);
    current.playVideo();
    setPreviewing(true);
  };

  const refused =
    inspection?.status === 'notEmbeddable' || inspection?.status === 'notFound'
      ? t.youtubeRefused[inspection.status]
      : null;
  const startQuery = start > 0 ? `&t=${Math.floor(start / 1000)}s` : '';

  return (
    <div className={styles.item}>
      <div className={styles.header}>
        <p className={styles.title}>
          <span className={styles.kind}>{t.youtube}</span>
          {inspection?.status === 'ok' && (
            <span className={styles.details}>
              {inspection.title} · {inspection.author}
            </span>
          )}
        </p>
        <div className={styles.headerActions}>
          <a
            className={buttonClass('ghost', { size: 'sm' })}
            href={`${youtubeWatchUrl(clip.videoId)}${startQuery}`}
            target="_blank"
            rel="noreferrer noopener"
            title={t.youtubeOpenTitle}
          >
            {t.youtubeOpen} ↗
          </a>
          <Button variant="ghost" size="sm" onClick={onRemove}>
            {t.remove}
          </Button>
        </div>
      </div>
      {refused && <p className={styles.problem}>{refused}</p>}
      {inspection?.status === 'unknown' && <p className={styles.note}>{t.youtubeUnchecked}</p>}
      <div className={styles.ytPreview} ref={host}>
        {!open && (
          <button type="button" className={styles.ytStart} onClick={() => setOpen(true)}>
            <img
              className={styles.ytThumb}
              src={`https://i.ytimg.com/vi/${clip.videoId}/hqdefault.jpg`}
              alt=""
              referrerPolicy="no-referrer"
            />
            <span className={styles.ytPlay} aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M8 5.2v13.6L19 12z" />
              </svg>
            </span>
            <span className={styles.ytStartLabel}>
              {t.youtubePreview} <small>{t.youtubePreviewNote}</small>
            </span>
          </button>
        )}
      </div>
      {problem && <p className={styles.problem}>{de.game.question.youtubeProblems[problem]}</p>}
      <div className={styles.range}>
        <TimeField
          label={t.start}
          valueMs={clip.startMs}
          placeholder="0:00"
          check={checkStart}
          onCommit={(ms) => commit(withRange(clip, ms, clip.endMs))}
          onTake={ready ? () => take('start') : null}
          takeLabel={t.takeStart}
        />
        <TimeField
          label={t.end}
          valueMs={clip.endMs}
          placeholder={t.endEmpty}
          check={checkEnd}
          onCommit={(ms) => commit(withRange(clip, clip.startMs, ms))}
          onTake={ready ? () => take('end') : null}
          takeLabel={t.takeEnd}
        />
      </div>
      {ready && (
        <Button variant="ghost" size="sm" onClick={togglePreview} aria-pressed={previewing}>
          {previewing ? `■ ${t.stopRange}` : `▶ ${t.playRange}`}
        </Button>
      )}
      <Checkbox
        label={t.hideVideo}
        checked={clip.hideVideo}
        onChange={(hideVideo) => onChange({ ...clip, hideVideo })}
      />
      <p className={cx(styles.note, styles.ytAds)}>{t.youtubeAds}</p>
    </div>
  );
}
