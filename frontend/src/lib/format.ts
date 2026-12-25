const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const dateTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const dateTimeSeconds = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const dateOnly = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const integer = new Intl.NumberFormat('en-GB');

export const formatDateTime = (iso: string): string => dateTime.format(new Date(iso));
export const formatDateTimeSeconds = (iso: string): string => dateTimeSeconds.format(new Date(iso));
export const formatDate = (iso: string): string => dateOnly.format(new Date(iso));
export const formatCount = (value: number): string => integer.format(value);

export function formatRelative(iso: string, now: number): string {
  const seconds = Math.round((now - new Date(iso).getTime()) / 1000);
  const distance = Math.abs(seconds);
  const suffix = (text: string) => (seconds >= 0 ? `${text} ago` : `in ${text}`);
  if (distance < 5) return 'just now';
  if (distance < MINUTE) return suffix(`${distance} s`);
  if (distance < HOUR) return suffix(`${Math.floor(distance / MINUTE)} min`);
  if (distance < DAY) return suffix(`${Math.floor(distance / HOUR)} h`);
  return suffix(`${Math.floor(distance / DAY)} d`);
}

/** Two units at most: 45 s, 12 min, 5 h 20 min, 3 d 4 h. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < MINUTE) return `${seconds} s`;
  if (seconds < HOUR) return `${Math.floor(seconds / MINUTE)} min`;
  if (seconds < 2 * DAY) {
    const minutes = Math.floor((seconds % HOUR) / MINUTE);
    const hours = `${Math.floor(seconds / HOUR)} h`;
    return minutes > 0 && seconds < 10 * HOUR ? `${hours} ${minutes} min` : hours;
  }
  const hours = Math.floor((seconds % DAY) / HOUR);
  return hours > 0 ? `${Math.floor(seconds / DAY)} d ${hours} h` : `${Math.floor(seconds / DAY)} d`;
}

export const formatPercent = (rate: number | null): string =>
  rate === null ? 'No data' : `${(rate * 100).toFixed(rate === 1 || rate === 0 ? 0 : 1)}%`;

/** For the certainty of the model, where decimals would claim too much. */
export const formatConfidence = (value: number): string => `${Math.round(value * 100)}%`;

export const formatHours = (hours: number | null): string =>
  hours === null ? 'No data' : `${hours.toFixed(1)} h`;
