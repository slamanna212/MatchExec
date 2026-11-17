/**
 * One source for how statuses look in the UI: badge label + colour for match / tournament / series / map statuses, and
 * the labels, colours and toast messages of the lifecycle transitions. Everything that shows a status uses this (or the
 * `StatusBadge` component built on it) so a status has the same colour on every page.
 *
 * Colours are Mantine palette names. Lifecycle: created gray -> gather blue -> assign orange -> battle green ->
 * complete violet; cancelled red. Series registration reads like signups (blue), active like a live event (green).
 */
import type { MantineColor } from '@mantine/core';

export interface StatusMeta {
  label: string;
  color: MantineColor;
}

const LIFECYCLE: Record<string, StatusMeta> = {
  created: { label: 'Created', color: 'gray' },
  gather: { label: 'Signups Open', color: 'blue' },
  assign: { label: 'Assigning', color: 'orange' },
  battle: { label: 'In Progress', color: 'green' },
  complete: { label: 'Complete', color: 'violet' },
  cancelled: { label: 'Cancelled', color: 'red' },
};

const STATUS_META: Record<string, StatusMeta> = {
  ...LIFECYCLE,
  // Series
  registration: { label: 'Registration', color: 'blue' },
  active: { label: 'Active', color: 'green' },
  // Series stages
  upcoming: { label: 'Upcoming', color: 'gray' },
  // Map / bracket-match / queue states
  pending: { label: 'Pending', color: 'gray' },
  ongoing: LIFECYCLE.battle,
  completed: LIFECYCLE.complete,
};

/** Label and colour for any status; unknown statuses show their raw value in gray. */
export function statusMeta(status: string | null | undefined): StatusMeta {
  if (!status) return { label: 'Unknown', color: 'gray' };
  return STATUS_META[status] ?? { label: status, color: 'gray' };
}

export const statusColor = (status: string | null | undefined): MantineColor => statusMeta(status).color;
export const statusLabel = (status: string | null | undefined): string => statusMeta(status).label;

export type EventKind = 'match' | 'tournament';

export interface TransitionAction {
  /** The status the action moves to. */
  status: string;
  label: string;
  color: MantineColor;
}

/** Colour of the button that moves an event INTO a status (shared by match and tournament screens). */
const ACTION_COLOR: Record<string, MantineColor> = { gather: 'blue', assign: 'orange', battle: 'green', complete: 'red', cancelled: 'red' };

const NEXT: Record<string, string> = { created: 'gather', gather: 'assign', assign: 'battle', battle: 'complete' };

const ACTION_LABEL: Record<EventKind, Record<string, string>> = {
  match: { gather: 'Start Signups', assign: 'Close Signups', battle: 'Start Match', complete: 'End Match' },
  tournament: { gather: 'Open Signups', assign: 'Close Signups', battle: 'Start Tournament', complete: 'End Tournament' },
};

/** The default "next step" button for an event in `status`, or null when it has none (complete / cancelled). */
export function nextTransition(kind: EventKind, status: string | null | undefined): TransitionAction | null {
  const next = status ? NEXT[status] : undefined;
  if (!next) return null;
  return { status: next, label: ACTION_LABEL[kind][next], color: ACTION_COLOR[next] };
}

export const transitionColor = (target: string): MantineColor => ACTION_COLOR[target] ?? 'blue';

/** Loading / success toast text for a transition to `target`. */
export function transitionMessages(kind: EventKind, target: string): { loading: string; success: string } {
  const noun = kind === 'match' ? 'Match' : 'Tournament';
  switch (target) {
    case 'gather': return { loading: 'Opening signups...', success: 'Signups opened successfully!' };
    case 'assign': return { loading: 'Closing signups...', success: 'Signups closed successfully!' };
    case 'battle': return { loading: `Starting ${noun.toLowerCase()}...`, success: `${noun} started successfully!` };
    case 'complete': return { loading: `Ending ${noun.toLowerCase()}...`, success: `${noun} ended successfully!` };
    case 'cancelled': return { loading: `Cancelling ${noun.toLowerCase()}...`, success: `${noun} cancelled` };
    default: return { loading: 'Processing...', success: 'Status updated successfully!' };
  }
}

export const TOURNAMENT_FORMAT_LABELS: Record<string, string> = {
  'single-elimination': 'Single Elim',
  'double-elimination': 'Double Elim',
  'cumulative-points': 'Cumulative',
};

export const tournamentFormatLabel = (format: string | null | undefined): string =>
  (format && TOURNAMENT_FORMAT_LABELS[format]) || format || '';
