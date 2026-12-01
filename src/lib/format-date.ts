/**
 * Date display and form helpers for the web client.
 *
 * Time zones: MatchExec stores and schedules everything in UTC (the image runs with TZ=UTC; the API returns ISO-8601
 * strings with a `Z`). The browser shows those instants in the viewer's own time zone. Every helper here goes through a
 * real `Date`, so the conversion is always UTC instant -> local display and local input -> UTC instant; never format a
 * stored timestamp by slicing its ISO string (that shows UTC wall-clock time as if it were local).
 *
 * The far-future "unscheduled" placeholder (`UNSCHEDULED_START`) is shown as "Unscheduled" by every formatter.
 */
import { isUnscheduled, UNSCHEDULED_LABEL } from '@/shared/schedule';

export type DateInput = string | number | Date | null | undefined;

const LOCALE = 'en-US';

/** A valid Date or null (empty, unparseable). */
export function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatter(options: Intl.DateTimeFormatOptions, method: 'toLocaleString' | 'toLocaleDateString' | 'toLocaleTimeString' = 'toLocaleString') {
  function format(value: DateInput): string;
  function format(value: DateInput, fallback: string): string;
  function format(value: DateInput, fallback: null): string | null;
  function format(value: DateInput, fallback: string | null = 'N/A'): string | null {
    if (isUnscheduled(value as string | number | Date | null | undefined)) return UNSCHEDULED_LABEL;
    const d = toDate(value);
    return d ? d[method](LOCALE, options) : fallback;
  }
  return format;
}

/** `11/14/2026` */
export const formatDate = formatter({}, 'toLocaleDateString');
/** `11/14/2026, 3:05 PM` */
export const formatDateTime = formatter({ year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
/** `11/14, 3:05 PM` (cards and lists where the year is implied) */
export const formatShortDateTime = formatter({ month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
/** `Nov 14` */
export const formatMonthDay = formatter({ month: 'short', day: 'numeric' }, 'toLocaleDateString');
/** `Nov 14, 3:05 PM` */
export const formatMonthDayTime = formatter({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
/** `3:05:09 PM` */
export const formatTime = formatter({}, 'toLocaleTimeString');

/** `just now`, `5m ago`, `3h ago`, `2d ago` (relative to `now`). */
export function formatRelativeTime(value: DateInput, now: number = Date.now()): string {
  const d = toDate(value);
  if (!d) return 'N/A';
  const mins = Math.floor((now - d.getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Local `YYYY-MM-DD` and `HH:mm` for `<input type="date">` / `<input type="time">`, from a stored UTC timestamp.
 * Empty strings for a missing, invalid or unscheduled value.
 */
export function toLocalDateTimeInputs(value: DateInput): { date: string; time: string } {
  const d = isUnscheduled(value as string | number | Date | null | undefined) ? null : toDate(value);
  if (!d) return { date: '', time: '' };
  return {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

/** The UTC ISO string for local date + time inputs (the inverse of `toLocalDateTimeInputs`); null when either is empty. */
export function fromLocalDateTimeInputs(date: string, time: string): string | null {
  if (!date || !time) return null;
  const d = new Date(`${date}T${time}:00`); // no zone suffix: parsed as local time
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
