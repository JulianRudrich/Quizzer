import { type CSSProperties, useEffect, useId, useRef, useState } from 'react';
import { buttonClass } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { soundSettings, useSoundSettings } from '../media/settings';
import { useGame } from './context';
import styles from './SoundControl.module.css';

const t = de.game.sound;

/** A loudspeaker with as many waves as it is loud; crossed out when muted. */
function SpeakerIcon({ volume }: { volume: number }) {
  return (
    <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9.5h3.2L12 5.2v13.6l-4.8-4.3H4z" fill="currentColor" />
      {volume === 0 ? (
        <path d="m16 9.5 5 5m0-5-5 5" />
      ) : (
        <>
          <path d="M15.4 9.2a4 4 0 0 1 0 5.6" />
          {volume > 0.5 && <path d="M18.2 6.6a7.6 7.6 0 0 1 0 10.8" />}
        </>
      )}
    </svg>
  );
}

/** How loud clips and effects are on this device. */
function VolumeSlider() {
  const volume = useSoundSettings((settings) => settings.volume);
  const percent = Math.round(volume * 100);
  return (
    <div className={styles.volume}>
      <SpeakerIcon volume={volume} />
      <span className={styles.label}>{t.volume}</span>
      <span className={styles.percent}>{percent} %</span>
      <input
        className={styles.slider}
        type="range"
        min={0}
        max={100}
        step={5}
        value={percent}
        aria-label={t.volume}
        aria-valuetext={`${percent} %`}
        style={{ '--fill': `${percent}%` } as CSSProperties}
        onChange={(event) => soundSettings.setState({ volume: Number(event.target.value) / 100 })}
      />
    </div>
  );
}

/**
 * The sound menu: volume and sound effects. In the header with its name; `compact` is a round
 * button for the corner of the question.
 */
export function SoundControl({ compact = false }: { compact?: boolean }) {
  const { pool } = useGame();
  const volume = useSoundSettings((settings) => settings.volume);
  const effects = useSoundSettings((settings) => settings.effects);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panel = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={root} className={cx(styles.control, compact && styles.compact)}>
      <button
        type="button"
        className={compact ? styles.round : cx(buttonClass('ghost', { size: 'sm' }), styles.toggle)}
        aria-expanded={open}
        aria-controls={panel}
        aria-label={compact ? t.label : undefined}
        title={compact ? t.label : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <SpeakerIcon volume={volume} />
        {!compact && t.label}
      </button>
      <div id={panel} className={styles.panel} hidden={!open}>
        <VolumeSlider />
        <label className={styles.check}>
          <input
            type="checkbox"
            checked={effects}
            onChange={(event) => {
              soundSettings.setState({ effects: event.target.checked });
              // A sample, so that one hears how loud they are.
              if (event.target.checked) pool.effects.play('right', volume);
            }}
          />
          {t.effects}
        </label>
      </div>
    </div>
  );
}
