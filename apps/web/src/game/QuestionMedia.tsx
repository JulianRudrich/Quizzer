import type { ViewImage, ViewSide } from '@quizzer/engine';
import type { MediaSlot } from '@quizzer/shared';
import { type CSSProperties, useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { ZoomableImage } from '../components/ZoomableImage';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { useBusy, useGame, useView } from './context';
import styles from './QuestionMedia.module.css';
import { ClipName, SyncedClip } from './SyncedClip';

const t = de.game.question;

/** How long a new stage takes to fade in over the last one (see the stylesheet). */
const FADE_MS = 700;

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
      {image &&
        (slot === 'prompt' && image.reveal !== 'none' ? (
          <StagedImage image={image} label={imageLabel} />
        ) : (
          <ZoomableImage src={image.url} label={imageLabel} className={styles.image} />
        ))}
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

interface Layer {
  url: string;
  /** The whole image rather than an obscured stage. */
  final: boolean;
  loaded: boolean;
}

/** The stages shown so far, on top of each other: a new one fades in, then those below go. */
function useLayers(image: ViewImage): [Layer[], (url: string) => void] {
  const { url, final } = image;
  const [layers, setLayers] = useState<Layer[]>([{ url, final, loaded: false }]);
  if (layers.at(-1)?.url !== url) {
    // A new stage (adjusting state to a prop): it goes on top once loaded.
    setLayers([
      ...layers.filter((layer) => layer.loaded && layer.url !== url),
      { url, final, loaded: false },
    ]);
  }
  useEffect(() => {
    let shown = -1;
    layers.forEach((layer, index) => {
      if (layer.loaded) shown = index;
    });
    if (shown <= 0) return;
    const timer = setTimeout(() => setLayers((current) => current.slice(shown)), FADE_MS);
    return () => clearTimeout(timer);
  }, [layers]);
  const loaded = (done: string) =>
    setLayers((current) =>
      current.map((layer) => (layer.url === done ? { ...layer, loaded: true } : layer)),
    );
  return [layers, loaded];
}

/**
 * The question's image uncovered stage by stage (blurred or pixelated by the server). The host
 * moves it on and sees the whole image in a corner meanwhile.
 */
function StagedImage({ image, label }: { image: ViewImage; label: string }) {
  const host = useView().role === 'host';
  const [layers, loaded] = useLayers(image);
  // Every stage has the image's proportions: the first one loaded sets the frame.
  const [aspect, setAspect] = useState<number | null>(null);
  const pixelated = image.reveal === 'pixelate';
  return (
    <div className={styles.staged}>
      <ZoomableImage src={image.url} zoomSrc={image.fullUrl ?? image.url} label={label}>
        <div
          className={styles.frame}
          style={aspect === null ? undefined : ({ '--aspect': aspect } as CSSProperties)}
        >
          {layers.map((layer) => (
            <img
              key={layer.url}
              className={cx(
                styles.layer,
                layer.loaded && styles.loaded,
                pixelated && !layer.final && styles.pixelated,
              )}
              src={layer.url}
              alt={layer.url === image.url ? label : ''}
              onLoad={(event) => {
                const { naturalWidth, naturalHeight } = event.currentTarget;
                if (naturalWidth > 0 && naturalHeight > 0)
                  setAspect((current) => current ?? naturalWidth / naturalHeight);
                loaded(layer.url);
              }}
            />
          ))}
          {!image.final && <StageBadge step={image.step} steps={image.steps} />}
          {host && image.fullUrl && !image.final && (
            <img
              className={styles.inset}
              src={image.fullUrl}
              alt={t.wholeForYou}
              title={t.wholeForYou}
            />
          )}
        </div>
      </ZoomableImage>
      {host && <StageControls image={image} />}
    </div>
  );
}

/** Which stage is shown: dots and "2/4" in the image's corner. */
function StageBadge({ step, steps }: { step: number; steps: number }) {
  return (
    <span className={styles.badge} role="status" aria-label={t.stage(step + 1, steps)}>
      <span className={styles.dots} aria-hidden="true">
        {Array.from({ length: steps }, (_, index) => (
          <i key={index} className={cx(index <= step && styles.lit)} />
        ))}
      </span>
      <span aria-hidden="true">{t.stageShort(step + 1, steps)}</span>
    </span>
  );
}

/** For hosts: one stage on, back, or straight to the whole image. */
function StageControls({ image }: { image: ViewImage }) {
  const { session } = useGame();
  const busy = useBusy();
  const go = (step: number) => void session.send({ type: 'setImageStep', step });
  return (
    <div className={styles.controls} role="group" aria-label={t.stageControls}>
      <button
        type="button"
        className={styles.back}
        disabled={busy || image.step === 0}
        onClick={() => go(image.step - 1)}
        aria-label={t.stageBack}
        title={t.stageBack}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M14.5 6l-6 6 6 6" />
        </svg>
      </button>
      <span className={styles.stageText}>
        {image.final ? t.stageWhole : t.stage(image.step + 1, image.steps)}
      </span>
      <span className={styles.actions}>
        <Button size="sm" disabled={busy || image.final} onClick={() => go(image.step + 1)}>
          {t.sharper[image.reveal === 'pixelate' ? 'pixelate' : 'blur']}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={busy || image.final}
          onClick={() => go(image.steps)}
        >
          {t.showWhole}
        </Button>
      </span>
    </div>
  );
}
