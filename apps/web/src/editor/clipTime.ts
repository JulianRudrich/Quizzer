import { QUIZ_LIMITS } from '@quizzer/shared';

/**
 * Clip positions as people type them: seconds ("75", "75,5") or minutes and seconds
 * ("1:15", "1:15,5"), with a comma or a dot. Shown as "1:15,5".
 */

/** Milliseconds, or null for anything else (also beyond the longest allowed position). */
export function parseClipTime(text: string): number | null {
  const match = /^\s*(?:(\d{1,3}):)?(\d{1,5})(?:[,.](\d{1,3}))?\s*$/.exec(text);
  if (!match) return null;
  const [, minutes, seconds = '0', fraction = ''] = match;
  if (minutes !== undefined && Number(seconds) >= 60) return null;
  const ms =
    (Number(minutes ?? 0) * 60 + Number(seconds)) * 1000 +
    Math.round(Number(`0.${fraction || '0'}`) * 1000);
  return ms <= QUIZ_LIMITS.clipMs ? ms : null;
}

/** "0:07", "1:15,5", "12:00,25"; tenths and hundredths only when there are some. */
export function formatClipTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  const rest = Math.round(ms % 1000);
  const fraction = rest === 0 ? '' : `,${String(rest).padStart(3, '0').replace(/0+$/, '')}`;
  return `${minutes}:${seconds}${fraction}`;
}
