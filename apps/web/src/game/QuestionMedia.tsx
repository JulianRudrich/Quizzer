import type { ViewSide } from '@quizzer/engine';
import type { MediaSlot } from '@quizzer/shared';
import { ZoomableImage } from '../components/ZoomableImage';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './QuestionMedia.module.css';
import { ClipName, SyncedClip } from './SyncedClip';

const t = de.game.question;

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
      {image && <ZoomableImage src={image.url} label={imageLabel} className={styles.image} />}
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
