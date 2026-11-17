export type BackupPreset = 'daily' | '12h' | 'weekly' | 'custom';

export const PRESET_OPTIONS: Array<{ value: BackupPreset; label: string; line: string }> = [
  { value: 'daily', label: 'Daily', line: 'Daily at 04:00 UTC' },
  { value: '12h', label: 'Every 12 hours', line: 'Every 12 hours (04:00 and 16:00 UTC)' },
  { value: 'weekly', label: 'Weekly', line: 'Weekly on Sunday at 04:00 UTC' },
  { value: 'custom', label: 'Custom', line: 'Custom schedule' },
];

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const time = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** A past backup in the viewer's local time: "Today, 04:00" / "Yesterday, 04:00" / "Wed, Nov 4, 04:00". */
export function formatBackupDate(date: Date, now: Date = new Date()): string {
  const days = Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / 864e5);
  if (days === 0) return `Today, ${time(date)}`;
  if (days === 1) return `Yesterday, ${time(date)}`;
  return `${date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}, ${time(date)}`;
}

/** Lower-cased prose form: "today at 04:00", "yesterday at 04:00", "Wed, Nov 4 at 04:00". */
export function formatBackupDateProse(date: Date, now: Date = new Date()): string {
  const days = Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / 864e5);
  if (days === 0) return `today at ${time(date)}`;
  if (days === 1) return `yesterday at ${time(date)}`;
  return `${date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} at ${time(date)}`;
}

/** UTC hours each preset runs at (the scheduler evaluates every cron in UTC). */
const PRESET_UTC_HOURS: Partial<Record<BackupPreset, number[]>> = { daily: [4], '12h': [4, 16], weekly: [4] };

/**
 * Next scheduled run of a preset as an instant. The presets are UTC times (04:00 / 16:00 UTC, weekly on Sunday UTC);
 * null for custom cron expressions (the server is the only thing that evaluates those).
 */
export function nextRunAt(preset: BackupPreset, now: Date = new Date()): Date | null {
  const hours = PRESET_UTC_HOURS[preset];
  if (!hours) return null;
  for (let day = 0; day <= 7; day++) {
    for (const hour of hours) {
      const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + day, hour, 0));
      if (t.getTime() > now.getTime() && (preset !== 'weekly' || t.getUTCDay() === 0)) return t;
    }
  }
  return null;
}

/**
 * Next scheduled run as prose in the viewer's local time ("today at 23:00", "tomorrow at 05:00", "Sunday at 00:00"),
 * or null for custom cron expressions.
 */
export function nextRunLabel(preset: BackupPreset, now: Date = new Date()): string | null {
  const at = nextRunAt(preset, now);
  if (!at) return null;
  const days = Math.round((startOfDay(at).getTime() - startOfDay(now).getTime()) / 864e5);
  if (days === 0) return `today at ${time(at)}`;
  if (days === 1) return `tomorrow at ${time(at)}`;
  return `${at.toLocaleDateString('en-US', { weekday: 'long' })} at ${time(at)}`;
}
