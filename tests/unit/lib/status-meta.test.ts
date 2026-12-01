import { describe, expect, it } from 'vitest';
import {
  nextTransition, statusColor, statusLabel, statusMeta, tournamentFormatLabel, transitionColor, transitionMessages,
} from '../../../src/lib/status-meta';

describe('status-meta', () => {
  it('gives every lifecycle status one label and colour', () => {
    expect(statusMeta('created')).toEqual({ label: 'Created', color: 'gray' });
    expect(statusMeta('gather')).toEqual({ label: 'Signups Open', color: 'blue' });
    expect(statusMeta('assign')).toEqual({ label: 'Assigning', color: 'orange' });
    expect(statusMeta('battle')).toEqual({ label: 'In Progress', color: 'green' });
    expect(statusMeta('complete')).toEqual({ label: 'Complete', color: 'violet' });
    expect(statusMeta('cancelled')).toEqual({ label: 'Cancelled', color: 'red' });
  });

  it('maps map / bracket statuses onto the lifecycle colours', () => {
    expect(statusColor('ongoing')).toBe(statusColor('battle'));
    expect(statusColor('completed')).toBe(statusColor('complete'));
    expect(statusLabel('pending')).toBe('Pending');
  });

  it('covers series statuses', () => {
    expect(statusColor('registration')).toBe('blue');
    expect(statusColor('active')).toBe('green');
  });

  it('falls back to the raw value in gray', () => {
    expect(statusMeta('weird')).toEqual({ label: 'weird', color: 'gray' });
    expect(statusMeta(null)).toEqual({ label: 'Unknown', color: 'gray' });
    expect(statusColor('COMPLETED')).toBe('gray');
  });

  it('nextTransition walks the lifecycle with kind-specific labels', () => {
    expect(nextTransition('match', 'created')).toEqual({ status: 'gather', label: 'Start Signups', color: 'blue' });
    expect(nextTransition('tournament', 'created')?.label).toBe('Open Signups');
    expect(nextTransition('match', 'gather')).toEqual({ status: 'assign', label: 'Close Signups', color: 'orange' });
    expect(nextTransition('match', 'assign')?.status).toBe('battle');
    expect(nextTransition('tournament', 'battle')).toEqual({ status: 'complete', label: 'End Tournament', color: 'red' });
    expect(nextTransition('match', 'complete')).toBeNull();
    expect(nextTransition('match', undefined)).toBeNull();
  });

  it('transition colours and messages', () => {
    expect(transitionColor('battle')).toBe('green');
    expect(transitionColor('nope')).toBe('blue');
    expect(transitionMessages('match', 'battle')).toEqual({ loading: 'Starting match...', success: 'Match started successfully!' });
    expect(transitionMessages('tournament', 'complete').success).toBe('Tournament ended successfully!');
    expect(transitionMessages('match', 'gather').loading).toBe('Opening signups...');
    expect(transitionMessages('match', 'x')).toEqual({ loading: 'Processing...', success: 'Status updated successfully!' });
  });

  it('tournament format labels', () => {
    expect(tournamentFormatLabel('single-elimination')).toBe('Single Elim');
    expect(tournamentFormatLabel('cumulative-points')).toBe('Cumulative');
    expect(tournamentFormatLabel('custom')).toBe('custom');
    expect(tournamentFormatLabel(null)).toBe('');
  });
});
