import type { ViewImage, ViewSide } from '@quizzer/engine';
import type { MediaSlot } from '@quizzer/shared';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './QuestionMedia.module.css';
import { ClipName, SyncedClip } from './SyncedClip';

const t = de.game.question;

/** An image that can be shown as large as the screen (a click on it, or its button). */
function ZoomableImage({ image, label }: { image: ViewImage; label: string }) {
  const [zoomed, setZoomed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);

  const close = () => {
    setZoomed(false);
    opener.current?.focus();
  };
  // Escape closes only the large view, not the question around it.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  useEffect(() => {
    if (!zoomed) return;
    closer.current?.focus();
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, [zoomed]);

  return (
    <div className={styles.figure}>
      <img className={styles.image} src={image.url} alt={label} onClick={() => setZoomed(true)} />
      <button
        ref={opener}
        type="button"
        className={styles.zoomButton}
        onClick={() => setZoomed(true)}
        aria-label={t.zoom}
        title={t.zoom}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5" />
        </svg>
      </button>
      {zoomed && (
        <div className={styles.zoom} role="dialog" aria-modal="true" aria-label={label}>
          <button
            ref={closer}
            type="button"
            className={styles.zoomClose}
            onClick={close}
            aria-label={t.zoomClose}
          >
            <img className={styles.zoomImage} src={image.url} alt="" />
          </button>
        </div>
      )}
    </div>
  );
}

/** Image and clip of a question side as the game shows them. */
export function QuestionMedia({
  side,
  slot,
  imageLabel,
  className,
}: {
  side: ViewSide;
  slot: MediaSlot;
  imageLabel: string;
  className?: string;
}) {
  const { image, clip } = side;
  if (!image && !clip) return null;
  return (
    <div className={cx(styles.media, className)}>
      {image && <ZoomableImage image={image} label={imageLabel} />}
      {clip &&
        (clip.kind === 'youtube' ? (
          <p className={styles.note}>
            <ClipName clip={clip} /> {t.clipYoutubeLater}
          </p>
        ) : (
          <SyncedClip slot={slot} clip={clip} playback={side.playback} />
        ))}
    </div>
  );
}
