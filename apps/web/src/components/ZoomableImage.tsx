import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from 'react';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import styles from './ZoomableImage.module.css';

/**
 * An image that can be shown as large as the screen: a click on it, or its button. Escape or a
 * click anywhere closes the large view (and only that, not a dialog around it).
 */
export function ZoomableImage({
  src,
  zoomSrc = src,
  label,
  className,
  children,
}: {
  src: string;
  /** A larger version for the large view, e.g. the full image behind a thumbnail. */
  zoomSrc?: string;
  label: string;
  /** Size and look of the image in place. */
  className?: string;
  /** Shown in place instead of the plain image (which still opens the large view). */
  children?: ReactNode;
}) {
  const [zoomed, setZoomed] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);
  const t = de.media;

  const close = () => {
    setZoomed(false);
    opener.current?.focus();
  };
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
      {children === undefined ? (
        <img
          className={cx(styles.image, className)}
          src={src}
          alt={label}
          onClick={() => setZoomed(true)}
        />
      ) : (
        <div className={cx(styles.image, className)} onClick={() => setZoomed(true)}>
          {children}
        </div>
      )}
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
            <img className={styles.zoomImage} src={zoomSrc} alt="" />
          </button>
        </div>
      )}
    </div>
  );
}
