/**
 * `/api/series/:id/...` playoff routes: seed preview, seeding a planned event, stage completion (see docs/series-plan.md
 * section 4, "E (playoffs)"). Thin handlers over `src/lib/series/playoffs.ts`; mounted from `series.ts`.
 */
import { Hono } from 'hono';
import { db } from '../../../lib/db';
import { completeStage, getProjectedBracket, getSeedPreview, seedPlayoffEvent } from '@/lib/series';
import { HttpError, readJsonObject } from '../http';

/** Validates the optional seed body: `{}` and an empty body both mean "use the computed qualifiers". */
function parseSeedBody(body: Record<string, unknown>): { entrant_ids?: string[]; force?: boolean } {
  const { entrant_ids: ids, force } = body;
  if (force !== undefined && typeof force !== 'boolean') throw HttpError.badRequest('force must be a boolean');
  if (ids === undefined || ids === null) return { force };
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || id === '')) throw HttpError.badRequest('entrant_ids must be an array of entrant ids');
  return { entrant_ids: ids as string[], force };
}

export const seriesPlayoffsRoutes = new Hono()
  .get('/:seriesId/events/:eventId/seed-preview', async (c) => {
    return c.json(await getSeedPreview(db, c.req.param('seriesId'), c.req.param('eventId')));
  })

  .get('/:seriesId/events/:eventId/projected-bracket', async (c) => {
    return c.json(await getProjectedBracket(db, c.req.param('seriesId'), c.req.param('eventId')));
  })

  .post('/:seriesId/events/:eventId/seed', async (c) => {
    const body = parseSeedBody(await readJsonObject(c));
    const result = await seedPlayoffEvent(db, c.req.param('seriesId'), c.req.param('eventId'), body);
    return c.json(result, 201);
  })

  .post('/:seriesId/stages/:stageId/complete', async (c) => {
    return c.json(await completeStage(db, c.req.param('seriesId'), c.req.param('stageId')));
  });
