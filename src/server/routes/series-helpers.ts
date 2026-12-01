/** Small helpers shared by the `/api/series/**` routers (series.ts, series-entrants.ts, series-builder.ts, series-playoffs.ts). */
import { db } from '../../../lib/db';
import { gamesStamp, getStandingsFingerprint, seriesBatchesStamp } from '@/lib/series';

/**
 * ETag fingerprint for the polled series page endpoints (summary, events, batches): the standings fingerprint (series,
 * stages, events, entrants, rosters and every match / tournament row behind its events) plus batches and games.
 */
export function seriesPageFingerprint(seriesId: string): Promise<string | null> {
  return getStandingsFingerprint(db, seriesId, [seriesBatchesStamp, gamesStamp()]);
}
