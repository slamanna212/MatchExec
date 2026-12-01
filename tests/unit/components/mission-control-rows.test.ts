import { describe, expect, it } from 'vitest';
import {
  buildMissionControlRows, type MatchItem, type SeriesItem, type TournamentItem,
} from '@/components/mission-control-rows';

const match = (id: string, extra: Partial<MatchItem> = {}): MatchItem => ({ id, name: `M ${id}`, status: 'gather', ...extra });
const tournament = (id: string, extra: Partial<TournamentItem> = {}): TournamentItem => ({ id, name: `T ${id}`, status: 'gather', ...extra });
const series = (id: string, extra: Partial<SeriesItem> = {}): SeriesItem => ({
  id, name: `S ${id}`, status: 'active', event_count: 4, completed_event_count: 1, participant_count: 8, ...extra,
});

const shape = (rows: ReturnType<typeof buildMissionControlRows>) => rows.map((r) => `${r.depth}:${r.key}`);

describe('buildMissionControlRows', () => {
  it('nests tournament matches under their tournament and keeps standalone matches top-level', () => {
    const rows = buildMissionControlRows(
      [match('a', { tournament_id: 't1', tournament_name: 'T t1' }), match('b')],
      [tournament('t1', { start_time: '2026-01-01T00:00:00Z' })],
    );
    expect(shape(rows)).toEqual(['0:tournament-t1', '1:match-a', '0:match-b']);
    expect(rows[0].navigateTo).toBe('/tournaments/t1');
  });

  it('shows a series as a top-level row with its matches and tournaments nested below', () => {
    const rows = buildMissionControlRows(
      [
        match('direct', { series: [{ id: 's1', name: 'S s1' }], start_time: '2026-02-02T00:00:00Z' }),
        match('tm', { tournament_id: 't1', series: [{ id: 's1', name: 'S s1' }] }),
        match('solo', { start_time: '2027-01-01T00:00:00Z' }),
      ],
      [tournament('t1', { series: [{ id: 's1', name: 'S s1' }], start_time: '2026-02-01T00:00:00Z' })],
      [series('s1', { start_date: '2026-01-01T00:00:00Z' })],
    );
    expect(shape(rows)).toEqual(['0:series-s1', '1:tournament-t1', '2:match-tm', '1:match-direct', '0:match-solo']);
    expect(rows[0]).toMatchObject({ type: 'series', navigateTo: '/series/s1', progress: 25, participant_count: 8 });
  });

  it('keeps series events top-level when their series is not listed', () => {
    const rows = buildMissionControlRows([match('a', { series: [{ id: 'gone', name: 'Old' }] })], [], []);
    expect(shape(rows)).toEqual(['0:match-a']);
  });

  it('places an event in multiple series under the first listed one only', () => {
    const rows = buildMissionControlRows(
      [match('a', { series: [{ id: 'gone', name: 'Old' }, { id: 's2', name: 'S s2' }, { id: 's1', name: 'S s1' }] })],
      [],
      [series('s1'), series('s2')],
    );
    expect(rows.filter((r) => r.key === 'match-a')).toHaveLength(1);
    const idx = rows.findIndex((r) => r.key === 'match-a');
    expect(rows[idx - 1].key).toBe('series-s2');
  });

  it('sorts a series with a live event to the top and orders a series without a start by its earliest event', () => {
    const rows = buildMissionControlRows(
      [
        match('early', { start_time: '2026-01-01T00:00:00Z' }),
        match('live', { status: 'battle', series: [{ id: 'sLive', name: 'x' }], start_time: '2026-06-01T00:00:00Z' }),
        match('mid', { series: [{ id: 'sNoStart', name: 'y' }], start_time: '2026-03-01T00:00:00Z' }),
        match('late', { start_time: '2026-05-01T00:00:00Z' }),
      ],
      [],
      [series('sLive', { start_date: '2026-12-01T00:00:00Z' }), series('sNoStart')],
    );
    expect(shape(rows).filter((k) => k.startsWith('0:'))).toEqual([
      '0:series-sLive', '0:match-early', '0:series-sNoStart', '0:match-late',
    ]);
  });

  it('falls back to the series game for the identity and reports 0 progress without events', () => {
    const [row] = buildMissionControlRows([], [], [
      series('s', { event_count: 0, completed_event_count: 0, series_game: { game_icon: '/g.png', game_color: '#123456' } }),
    ]);
    expect(row).toMatchObject({ game_icon: '/g.png', game_color: '#123456', progress: 0 });
  });

  it('hides matches of a tournament that is not listed', () => {
    expect(buildMissionControlRows([match('a', { tournament_id: 'done' })], [])).toEqual([]);
  });
});
