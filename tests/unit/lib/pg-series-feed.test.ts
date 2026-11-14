// @vitest-environment node
/** Series lifecycle entries in the activity feed: creation, status changes and stage completion. */
import { describe, expect, it, vi } from 'vitest';
import { asc, eq } from 'drizzle-orm';
import { setupPgTestFile, getPgTestDb } from '../../utils/pg-test-db';
import { insertSeries, insertStage } from '../../utils/pg-series-fixtures';
import { completeStage, createSeriesWithLayout, transitionSeries } from '@/lib/series';
import { activityFeed } from '../../../lib/db/schema';
import { db } from '../../../lib/db';

vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warning: vi.fn(), info: vi.fn(), debug: vi.fn(), reload: vi.fn() } }));

setupPgTestFile();
const feedOf = (seriesId: string) =>
  getPgTestDb().select().from(activityFeed).where(eq(activityFeed.series_id, seriesId)).orderBy(asc(activityFeed.created_at));

describe('series feed events', () => {
  it('logs series creation', async () => {
    const id = await createSeriesWithLayout(db, { name: 'Spring League' } as Parameters<typeof createSeriesWithLayout>[1]);
    const rows = await feedOf(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ event_type: 'series_created', title: 'Series Created', description: '"Spring League" was created' });
  });

  it('logs registration, start and completion', async () => {
    const s = await insertSeries({ name: 'Cup', status: 'created' });
    await transitionSeries(db, s.id, 'registration');
    await transitionSeries(db, s.id, 'active');
    await transitionSeries(db, s.id, 'complete');
    expect((await feedOf(s.id)).map((r) => r.event_type)).toEqual(['series_phase_changed', 'series_started', 'series_completed']);
  });

  it('logs cancellation', async () => {
    const s = await insertSeries({ name: 'Dropped', status: 'registration' });
    await transitionSeries(db, s.id, 'cancelled');
    const rows = await feedOf(s.id);
    expect(rows.map((r) => r.event_type)).toEqual(['series_cancelled']);
    expect(rows[0].description).toBe('"Dropped" was cancelled');
  });

  it('logs stage completion and names the next stage', async () => {
    const s = await insertSeries({ name: 'Season', status: 'active' });
    const first = await insertStage(s.id, { name: 'Regular Season', status: 'active' });
    await insertStage(s.id, { name: 'Playoffs', status: 'upcoming' });
    await completeStage(db, s.id, first.id);
    const rows = (await feedOf(s.id)).filter((r) => r.event_type === 'series_stage_completed');
    expect(rows).toHaveLength(1);
    expect(rows[0].description).toBe('"Regular Season" of Season is complete, "Playoffs" begins');
  });
});
