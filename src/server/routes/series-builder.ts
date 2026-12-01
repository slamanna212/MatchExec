/**
 * `/api/series/:id/...` event builder routes: create match / tournament / planned events, round-robin and race-calendar
 * generators, batches and entrant withdrawal (see docs/series-plan.md section 4, "C (builder)"). Thin handlers over
 * `src/lib/series`; mounted from `series.ts` before the `/:seriesId` routes.
 */
import { Hono } from 'hono';
import { db } from '../../../lib/db';
import {
  SeriesError, closeRegistration, commitRaceCalendar, commitRoundRobin, createPlannedBatch, createPlannedMatch, createSeriesMatchEvent,
  createSeriesPlannedEvent, createSeriesTournamentEvent, deleteBatch, fillPlannedMatch, generatePlannedBatch, getEntrant, getSeriesById,
  getSeriesEventDto, listBatches, listSeriesEventDtos, previewPlannedBatch, previewRaceCalendar, previewRoundRobin, regenerateBatch,
  updatePlannedBatch, updatePlannedMatch, validateCloseRegistrationBody, validateCreateMatchBody, validateCreatePlannedBody,
  validateCreatePlannedMatchBody, validateCreateTournamentBody, validateEntrantIds, validateFixtures, validateGeneratePlannedBody,
  validatePlannedBatchBody, validateRaceCalendarConfig, validateRoundRobinConfig, validateWithdrawBody, withdrawEntrant,
} from '@/lib/series';
import type {
  CloseRegistrationInput, CreatePlannedBatchInput, CreateSeriesMatchInput, CreateSeriesPlannedEventInput, CreateSeriesPlannedMatchInput,
  CreateSeriesTournamentInput, GeneratePlannedBatchInput, GeneratedFixture, RaceCalendarConfig, RoundRobinConfig,
} from '../../../shared/series-types';
import { HttpError, conditionalGet, readJsonObject, readOptionalJsonObject } from '../http';
import { seriesPageFingerprint } from './series-helpers';

async function requireSeries(seriesId: string): Promise<void> {
  if (!(await getSeriesById(db, seriesId))) throw new SeriesError('Series not found', 404);
}

async function eventDto(seriesId: string, eventId: string) {
  const event = await getSeriesEventDto(db, seriesId, eventId);
  if (!event) throw new SeriesError('Event not found in this series', 404);
  return event;
}

/** The events a generator made, in the order they were created. */
async function eventDtos(seriesId: string, ids: readonly string[]) {
  const wanted = new Set(ids);
  return (await listSeriesEventDtos(db, seriesId)).filter((e) => wanted.has(e.id));
}

/**
 * The config of a generator preview request. Commit bodies are `{ config, fixtures? }`, so a preview takes the same shape;
 * the raw config as the whole body (the original shape) is still accepted. A config itself never has a `config` key.
 */
function previewConfigOf(body: Record<string, unknown>): Record<string, unknown> {
  const inner = body.config;
  return inner !== null && typeof inner === 'object' && !Array.isArray(inner) ? (inner as Record<string, unknown>) : body;
}

export const seriesBuilderRoutes = new Hono()
  // ── create events ─────────────────────────────────────────────────────────
  .post('/:seriesId/events/match', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateCreateMatchBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const created = await createSeriesMatchEvent(db, seriesId, body as unknown as CreateSeriesMatchInput);
    return c.json({ event: await eventDto(seriesId, created.event_id), match_id: created.match_id }, 201);
  })

  .post('/:seriesId/events/tournament', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateCreateTournamentBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const created = await createSeriesTournamentEvent(db, seriesId, body as unknown as CreateSeriesTournamentInput);
    return c.json({ event: await eventDto(seriesId, created.event_id), tournament_id: created.tournament_id }, 201);
  })

  .post('/:seriesId/events/planned', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateCreatePlannedBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const id = await createSeriesPlannedEvent(db, seriesId, body as unknown as CreateSeriesPlannedEventInput);
    return c.json({ event: await eventDto(seriesId, id) }, 201);
  })

  .post('/:seriesId/events/planned-match', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateCreatePlannedMatchBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const id = await createPlannedMatch(db, seriesId, body as unknown as CreateSeriesPlannedMatchInput);
    return c.json({ event: await eventDto(seriesId, id) }, 201);
  })

  .patch('/:seriesId/events/:eventId/template', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateCreatePlannedMatchBody({ match: body.match });
    if (invalid) throw HttpError.badRequest(invalid);
    const eventId = c.req.param('eventId');
    await updatePlannedMatch(db, seriesId, eventId, body.match as CreateSeriesPlannedMatchInput['match']);
    return c.json({ event: await eventDto(seriesId, eventId) });
  })

  .post('/:seriesId/events/:eventId/fill', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    if (!Array.isArray(body.entrant_ids)) throw HttpError.badRequest('entrant_ids is required');
    const invalid = validateEntrantIds(body.entrant_ids);
    if (invalid) throw HttpError.badRequest(invalid);
    const eventId = c.req.param('eventId');
    const created = await fillPlannedMatch(db, seriesId, eventId, body.entrant_ids as string[]);
    return c.json({ event: await eventDto(seriesId, eventId), match_id: created.match_id }, 201);
  })

  .post('/:seriesId/close-registration', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateCloseRegistrationBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const result = await closeRegistration(db, seriesId, body as CloseRegistrationInput);
    return c.json({ ...result, series: await getSeriesById(db, seriesId) });
  })

  // ── planned batches (round robins / race calendars generated later) ───────
  .get('/:seriesId/batches', async (c) => {
    const seriesId = c.req.param('seriesId');
    // Polled by the series page together with the summary and events.
    return conditionalGet(c, await seriesPageFingerprint(seriesId), async () => {
      await requireSeries(seriesId);
      return c.json({ batches: await listBatches(db, seriesId) });
    });
  })

  .post('/:seriesId/batches', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validatePlannedBatchBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const id = await createPlannedBatch(db, seriesId, body as unknown as CreatePlannedBatchInput);
    return c.json({ batch: (await listBatches(db, seriesId)).find((b) => b.id === id) }, 201);
  })

  .patch('/:seriesId/batches/:batchId', async (c) => {
    const seriesId = c.req.param('seriesId');
    const batchId = c.req.param('batchId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    if (body.stage_id !== undefined && body.stage_id !== null && typeof body.stage_id !== 'string') throw HttpError.badRequest('stage_id must be a string or null');
    const batch = (await listBatches(db, seriesId)).find((b) => b.id === batchId);
    if (!batch) throw HttpError.notFound('Batch not found in this series');
    if (body.config !== undefined) {
      const invalid = validatePlannedBatchBody({ kind: batch.kind, config: body.config });
      if (invalid) throw HttpError.badRequest(invalid);
    }
    await updatePlannedBatch(db, seriesId, batchId, {
      ...(body.config !== undefined ? { config: body.config as RoundRobinConfig | RaceCalendarConfig } : {}),
      ...(body.stage_id !== undefined ? { stage_id: body.stage_id as string | null } : {}),
    });
    return c.json({ batch: (await listBatches(db, seriesId)).find((b) => b.id === batchId) });
  })

  .post('/:seriesId/batches/:batchId/preview', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readOptionalJsonObject(c);
    const invalid = validateGeneratePlannedBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    return c.json(await previewPlannedBatch(db, seriesId, c.req.param('batchId'), body as GeneratePlannedBatchInput));
  })

  .post('/:seriesId/batches/:batchId/generate', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readOptionalJsonObject(c);
    const invalid = validateGeneratePlannedBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const { division_overrides: _ignored, ...input } = body as GeneratePlannedBatchInput;
    const created = await generatePlannedBatch(db, seriesId, c.req.param('batchId'), input);
    return c.json({ batch_id: created.batch_id, events: await eventDtos(seriesId, created.event_ids) }, 201);
  })

  // ── generators ────────────────────────────────────────────────────────────
  .post('/:seriesId/generators/round-robin/preview', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const config = previewConfigOf(body);
    const invalid = validateRoundRobinConfig({ ...config });
    if (invalid) throw HttpError.badRequest(invalid.replace(/^config\./, ''));
    return c.json(await previewRoundRobin(db, seriesId, config as unknown as RoundRobinConfig));
  })

  .post('/:seriesId/generators/round-robin', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateRoundRobinConfig(body.config) ?? validateFixtures(body.fixtures);
    if (invalid) throw HttpError.badRequest(invalid);
    const created = await commitRoundRobin(db, seriesId, { config: body.config as RoundRobinConfig, fixtures: body.fixtures as GeneratedFixture[] | undefined });
    return c.json({ batch_id: created.batch_id, events: await eventDtos(seriesId, created.event_ids) }, 201);
  })

  .post('/:seriesId/generators/race-calendar/preview', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const config = previewConfigOf(body);
    const invalid = validateRaceCalendarConfig({ ...config });
    if (invalid) throw HttpError.badRequest(invalid.replace(/^config\./, ''));
    return c.json(await previewRaceCalendar(db, seriesId, config as unknown as RaceCalendarConfig));
  })

  .post('/:seriesId/generators/race-calendar', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateRaceCalendarConfig(body.config) ?? validateFixtures(body.fixtures);
    if (invalid) throw HttpError.badRequest(invalid);
    const created = await commitRaceCalendar(db, seriesId, { config: body.config as RaceCalendarConfig, fixtures: body.fixtures as GeneratedFixture[] | undefined });
    return c.json({ batch_id: created.batch_id, events: await eventDtos(seriesId, created.event_ids) }, 201);
  })

  // ── batches ───────────────────────────────────────────────────────────────
  .post('/:seriesId/batches/:batchId/regenerate', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const result = await regenerateBatch(db, seriesId, c.req.param('batchId'));
    return c.json({ removed: result.removed, events: await eventDtos(seriesId, result.event_ids) });
  })

  .delete('/:seriesId/batches/:batchId', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const result = await deleteBatch(db, seriesId, c.req.param('batchId'));
    return c.json({ success: true, removed: result.removed, kept: result.kept });
  })

  // ── withdraw ──────────────────────────────────────────────────────────────
  .post('/:seriesId/entrants/:entrantId/withdraw', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const invalid = validateWithdrawBody(body);
    if (invalid) throw HttpError.badRequest(invalid);
    const entrantId = c.req.param('entrantId');
    const result = await withdrawEntrant(db, seriesId, entrantId, { unplayed: body.unplayed as 'cancel' | 'forfeit' });
    return c.json({
      entrant: (await getEntrant(db, seriesId, entrantId)) ?? result.entrant,
      cancelled: result.cancelled,
      forfeited: result.forfeited,
      removed_from: result.removed_from,
    });
  });
