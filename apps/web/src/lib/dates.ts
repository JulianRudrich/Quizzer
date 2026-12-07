/** Dates as the group reads them: German, in German time (like the leaderboard's "this year"). */
const TIME_ZONE = 'Europe/Berlin';

const longDate = new Intl.DateTimeFormat('de-DE', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: TIME_ZONE,
});
const shortDate = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: TIME_ZONE,
});
const monthYear = new Intl.DateTimeFormat('de-DE', {
  month: 'long',
  year: 'numeric',
  timeZone: TIME_ZONE,
});
const time = new Intl.DateTimeFormat('de-DE', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: TIME_ZONE,
});
const parts = new Intl.DateTimeFormat('de-DE', {
  day: 'numeric',
  weekday: 'short',
  timeZone: TIME_ZONE,
});

/** "Samstag, 5. Dezember 2026" */
export function formatLongDate(iso: string): string {
  return longDate.format(new Date(iso));
}

/** "5. Dez. 2026" */
export function formatShortDate(iso: string): string {
  return shortDate.format(new Date(iso));
}

/** "Dezember 2026" */
export function formatMonth(iso: string): string {
  return monthYear.format(new Date(iso));
}

/** "20:15" */
export function formatTime(iso: string): string {
  return time.format(new Date(iso));
}

/** Day of the month and short weekday, for a calendar sheet: `{ day: '5', weekday: 'Sa' }`. */
export function calendarDay(iso: string): { day: string; weekday: string } {
  const found = parts.formatToParts(new Date(iso));
  return {
    day: found.find((part) => part.type === 'day')?.value ?? '',
    weekday: (found.find((part) => part.type === 'weekday')?.value ?? '').replace('.', ''),
  };
}

/** Whole minutes between two instants (at least 0). */
export function minutesBetween(fromIso: string, toIso: string): number {
  return Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60_000));
}
