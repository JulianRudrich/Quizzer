import type { ViewClip, ViewSide } from '@quizzer/engine';
import { useEffect, useRef } from 'react';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './QuestionMedia.module.css';

const t = de.game.question;

function clipName(clip: ViewClip): string {
  if (clip.kind === 'audio') return t.clipAudio;
  return clip.kind === 'video' ? t.clipVideo : t.clipYoutube;
}

/**
 * The host's own player for a clip, limited to its range. Playing it for everyone at the
 * same time is the next step; until then the host plays it (e.g. while sharing the screen).
 */
function HostClip({ clip }: { clip: Extract<ViewClip, { url: string }> }) {
  const player = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    const element = player.current;
    if (!element) return;
    const toStart = () => {
      if (clip.startMs > 0) element.currentTime = clip.startMs / 1000;
    };
    const atEnd = () => {
      if (clip.endMs !== null && element.currentTime * 1000 >= clip.endMs) {
        element.pause();
        toStart();
      }
    };
    element.addEventListener('loadedmetadata', toStart);
    element.addEventListener('timeupdate', atEnd);
    return () => {
      element.removeEventListener('loadedmetadata', toStart);
      element.removeEventListener('timeupdate', atEnd);
    };
  }, [clip.startMs, clip.endMs]);
  const setPlayer = (element: HTMLMediaElement | null) => {
    player.current = element;
  };

  const showVideo = clip.kind === 'video' && !clip.hideVideo;
  return (
    <div className={styles.clip}>
      {showVideo ? (
        <video
          ref={setPlayer}
          className={styles.video}
          src={clip.url}
          poster={clip.posterUrl ?? undefined}
          controls
          preload="auto"
        />
      ) : (
        <audio
          ref={setPlayer}
          className={styles.audio}
          src={clip.url}
          controls
          preload="auto"
          aria-label={clipName(clip)}
        />
      )}
      <p className={styles.note}>{t.clipHost}</p>
    </div>
  );
}

/** The kind of clip with its icon, e.g. "♪ Audio-Clip". */
export function ClipName({ clip }: { clip: ViewClip }) {
  return (
    <span className={styles.clipName}>
      <span className={styles.icon} aria-hidden="true">
        {clip.kind === 'audio' ? '♪' : '▶'}
      </span>
      {clipName(clip)}
    </span>
  );
}

/** Image and clip of a question side as the game shows them. */
export function QuestionMedia({
  side,
  imageLabel,
  host,
  className,
}: {
  side: ViewSide;
  imageLabel: string;
  host: boolean;
  className?: string;
}) {
  const { image, clip } = side;
  if (!image && !clip) return null;
  return (
    <div className={cx(styles.media, className)}>
      {image && <img className={styles.image} src={image.url} alt={imageLabel} />}
      {clip &&
        (host && clip.kind !== 'youtube' ? (
          <HostClip clip={clip} />
        ) : (
          <p className={styles.note}>
            <ClipName clip={clip} /> {t.clipPlayer}
          </p>
        ))}
    </div>
  );
}
