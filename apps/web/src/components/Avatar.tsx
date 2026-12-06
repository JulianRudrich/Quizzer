import { type CSSProperties, useState } from 'react';
import styles from './Avatar.module.css';

export function Avatar({
  src,
  name,
  size = 36,
}: {
  src: string | null;
  name: string;
  size?: number;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const sizeStyle = { '--size': `${size}px` } as CSSProperties;

  if (!src || failedSrc === src) {
    return (
      <span className={styles.fallback} style={sizeStyle} aria-hidden="true">
        {name.trim().charAt(0).toUpperCase() || '?'}
      </span>
    );
  }
  return (
    <img
      className={styles.avatar}
      style={sizeStyle}
      src={src}
      alt=""
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      onError={() => setFailedSrc(src)}
    />
  );
}
