import { useId } from 'react';
import { useAppName } from '../hooks/useAppName';
import { cx } from '../lib/cx';
import styles from './Logo.module.css';

/** The mascot: a T-rex head in amber, mouth open as if calling out an answer. Decorative. */
export function DinoMark({ className }: { className?: string }) {
  const gradient = `amber-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="5" x2="0" y2="47">
          <stop offset="0" stopColor="#ffeab0" />
          <stop offset="0.45" stopColor="#ffc552" />
          <stop offset="1" stopColor="#f39016" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${gradient})`}
        d="M9 47C7 38 6 28 9 20C12 11 19 6 28 6L38 6.5C43 6.8 46 9.5 46 14L46 18C46 20.5 44.5 22 42 22L27.5 22C26 22 25.6 23.4 26.8 24L40 28.2C42.2 28.9 42 31.6 39.8 32.2L30.5 34.6C26.2 35.6 23.6 37.8 23.2 41.5L22.6 47Z"
      />
      <path d="M31 22l1.2 2.6 1.2-2.6zM36 22l1.2 2.6 1.2-2.6z" fill="#fff4d9" />
      <circle cx="27.5" cy="13" r="2.7" fill="#081613" />
      <circle cx="28.4" cy="12.1" r="0.8" fill="#fff4d9" />
      <path
        d="M23.5 8.6Q27.5 7 31.6 9.2"
        fill="none"
        stroke="#081613"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <ellipse cx="42.2" cy="10.6" rx="1.3" ry="1" fill="#081613" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  const appName = useAppName();
  return (
    <h1 className={cx(styles.logo, className)}>
      <DinoMark className={styles.mark} />
      <span className={styles.word}>{appName}</span>
    </h1>
  );
}
