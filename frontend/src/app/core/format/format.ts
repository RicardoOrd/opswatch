/**
 * Number, duration and time formats of the interface. All `en-US` as in the mockups (`2,340 ms`,
 * `98.681%`, `09:30:00` on a 24-hour clock), in the time zone of the browser. Pure functions: the
 * clock comes in as an argument, so a test never depends on the current time.
 */

const DASH = '–';

/** What the tables show where there is no value. */
export const EMPTY_VALUE = DASH;

const INTEGER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const PERCENT = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
const CLOCK = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const CLOCK_SHORT = new Intl.DateTimeFormat('en-US', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const DAY_YEAR = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

export type Instant = string | number | Date;

export function toDate(value: Instant): Date {
  return value instanceof Date ? value : new Date(value);
}

/** `2,340` */
export function formatInt(value: number | null | undefined): string {
  return value === null || value === undefined ? EMPTY_VALUE : INTEGER.format(value);
}

/** `2,340 ms`, or a dash when there is no value. */
export function formatMs(value: number | null | undefined): string {
  return value === null || value === undefined ? EMPTY_VALUE : `${INTEGER.format(value)} ms`;
}

/** `98.681%` (the API gives up to three decimals), or a dash. */
export function formatPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? EMPTY_VALUE : `${PERCENT.format(value)}%`;
}

/** `18 s`, `16 min`, `2 h 5 min`, `4 d`: the largest units, rounded down. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
  }
  return `${Math.floor(hours / 24)} d`;
}

/** Seconds from `from` to `to` (never negative). */
function secondsBetween(from: Instant, to: Instant): number {
  return Math.max(0, (toDate(to).getTime() - toDate(from).getTime()) / 1000);
}

/** `In this state`: how long since the instant. */
export function formatSince(from: Instant | null | undefined, now: Instant): string {
  return from === null || from === undefined ? EMPTY_VALUE : formatDuration(secondsBetween(from, now));
}

/** `18 s ago` */
export function formatAgo(from: Instant | null | undefined, now: Instant): string {
  return from === null || from === undefined
    ? EMPTY_VALUE
    : `${formatDuration(secondsBetween(from, now))} ago`;
}

/** `Next check in 41 s`; once the time has passed, `Check due`. */
export function formatNextCheck(next: Instant | null | undefined, now: Instant): string {
  if (next === null || next === undefined) {
    return EMPTY_VALUE;
  }
  return toDate(next).getTime() > toDate(now).getTime()
    ? `Next check in ${formatDuration(Math.ceil(secondsBetween(now, next)))}`
    : 'Check due';
}

/** `09:30:00` */
export function formatClock(value: Instant): string {
  return CLOCK.format(toDate(value));
}

/** `09:30` */
export function formatClockShort(value: Instant): string {
  return CLOCK_SHORT.format(toDate(value));
}

/** `Nov 2` */
export function formatDay(value: Instant): string {
  return DAY.format(toDate(value));
}

/** The URL in pieces that may break after a `/` or a `.`, so a long one wraps without cutting words. */
export function splitUrl(url: string): string[] {
  return url.split(/(?<=[/.])/).filter((piece) => piece.length > 0);
}

/** `Dec 18, 2026` */
export function formatDate(value: Instant): string {
  return DAY_YEAR.format(toDate(value));
}

/** The full time for a `title`: `Dec 18, 2026, 09:30:00`. */
export function formatDateTime(value: Instant): string {
  return `${DAY_YEAR.format(toDate(value))}, ${formatClock(value)}`;
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  );
}

/** The time of a check: `09:30:00` today, `Dec 17 09:30:00` on another day. */
export function formatCheckTime(value: Instant, now: Instant): string {
  const date = toDate(value);
  return sameDay(date, toDate(now)) ? formatClock(date) : `${DAY.format(date)} ${formatClock(date)}`;
}

/** The `<time datetime>` value. */
export function isoOf(value: Instant): string {
  return toDate(value).toISOString();
}
