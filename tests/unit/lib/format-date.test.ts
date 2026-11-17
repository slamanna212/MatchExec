import { describe, expect, it } from 'vitest';
import {
  formatDate, formatDateTime, formatMonthDay, formatRelativeTime, formatShortDateTime, fromLocalDateTimeInputs, toDate, toLocalDateTimeInputs,
} from '../../../src/lib/format-date';

describe('format-date', () => {
  const iso = '2026-03-04T15:05:00.000Z';
  const local = new Date(iso);

  it('formats through a real Date in the viewer time zone', () => {
    expect(formatDateTime(iso)).toBe(local.toLocaleString('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }));
    expect(formatDate(iso)).toBe(local.toLocaleDateString('en-US'));
    expect(formatShortDateTime(iso)).toBe(local.toLocaleString('en-US', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }));
    expect(formatMonthDay(iso)).toBe(local.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }));
  });

  it('uses the fallback for empty or invalid input, null when asked', () => {
    expect(formatDateTime(null)).toBe('N/A');
    expect(formatDate('not a date')).toBe('N/A');
    expect(formatDate(undefined, '—')).toBe('—');
    expect(formatDateTime('', null)).toBeNull();
  });

  it('shows the unscheduled placeholder as "Unscheduled"', () => {
    expect(formatDateTime('2099-12-31T23:59:59.999Z')).toBe('Unscheduled');
    expect(formatDate('2099-12-31T23:59:59.999Z')).toBe('Unscheduled');
  });

  it('relative time', () => {
    const now = Date.parse(iso);
    expect(formatRelativeTime(new Date(now - 10_000), now)).toBe('just now');
    expect(formatRelativeTime(new Date(now - 5 * 60_000), now)).toBe('5m ago');
    expect(formatRelativeTime(new Date(now - 3 * 3_600_000), now)).toBe('3h ago');
    expect(formatRelativeTime(new Date(now - 2 * 86_400_000), now)).toBe('2d ago');
    expect(formatRelativeTime(null, now)).toBe('N/A');
  });

  it('date/time inputs round-trip a UTC instant through local wall-clock time', () => {
    const { date, time } = toLocalDateTimeInputs(iso);
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(time).toMatch(/^\d{2}:\d{2}$/);
    expect(fromLocalDateTimeInputs(date, time)).toBe(iso);
  });

  it('date/time inputs are empty for missing or unscheduled values', () => {
    expect(toLocalDateTimeInputs(null)).toEqual({ date: '', time: '' });
    expect(toLocalDateTimeInputs('2099-12-31T23:59:59.999Z')).toEqual({ date: '', time: '' });
    expect(fromLocalDateTimeInputs('', '10:00')).toBeNull();
  });

  it('toDate rejects invalid values', () => {
    expect(toDate('x')).toBeNull();
    expect(toDate(0)?.getTime()).toBe(0);
  });
});
