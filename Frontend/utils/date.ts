/**
 * Calendar-date helpers for "date only" values such as date of birth, joining date and attendance dates.
 *
 * Why not `date.toISOString().slice(0, 10)` / `new Date('2000-01-15')`?
 * Both work in UTC, which is not the user's calendar:
 *  - `toISOString()` converts to UTC first, so local midnight in a time zone ahead of UTC (e.g. India, UTC+5:30)
 *    becomes the *previous* day.
 *  - `new Date('2000-01-15')` parses a date-only string as UTC midnight, which is the *previous* day in
 *    time zones behind UTC (e.g. the Americas).
 * These helpers always use the device's local calendar.
 */

const pad = (n: number): string => String(n).padStart(2, '0');

const DATE_KEY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Formats a Date as `YYYY-MM-DD` using its local year, month and day. */
export function toDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Today's date as `YYYY-MM-DD` in the device's local time zone. */
export function todayKey(): string {
  return toDateKey(new Date());
}

/**
 * Parses `YYYY-MM-DD` as a *local* date (midnight local time).
 * Any other string (e.g. a full ISO timestamp from the API) falls back to the normal `Date` parser.
 */
export function parseDateKey(value: string): Date {
  const match = DATE_KEY.exec(value);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  return new Date(value);
}
