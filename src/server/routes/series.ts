/** `/api/series/**` (series CRUD, status transitions, events, standings, membership lookups). Thin handlers over `src/lib/series`. */
import { Hono } from 'hono';
import { db } from '../../../lib/db';
import {
  STANDINGS_AFFECTING_FIELDS, addSeriesEvent, createSeriesWithLayout, deleteSeries, editSeries, getSeriesById, getSeriesEventDto,
  getSeriesStandingsResponse, withStandingsCache, getSeriesSummary, findSeriesForMatch, findSeriesForTournament, listSeriesEventDtos, listSeriesSummaries,
  removeSeriesEvent, transitionSeries, updateSeriesEvent, validateEventOrder, validatePlacementFields, validatePointsMultiplier,
  validateLayout, validateSeriesBody, validateSeriesDates, SERIES_STATUSES,
  type AddSeriesEventInput, type CreateSeriesInput, type SeriesStatus, type UpdateSeriesEventInput, type UpdateSeriesInput,
} from '@/lib/series';
import type { SeriesLayoutInput } from '../../../shared/series-types';
import { HttpError, conditionalGet, readJsonObject } from '../http';
import { seriesPageFingerprint } from './series-helpers';
import { seriesBuilderRoutes } from './series-builder';
import { seriesEntrantsRoutes } from './series-entrants';
import { seriesPlayoffsRoutes } from './series-playoffs';

const VALID_STATUSES: readonly string[] = SERIES_STATUSES;

/** Series states in which an event's placement (stage / week / date) may still be moved around. */
const PLACEMENT_EDITABLE = ['created', 'registration', 'active'];
const STANDINGS_EDITABLE = ['created', 'registration'];

export const seriesRoutes = new Hono()
  // ── list / membership lookups / create ────────────────────────────────────
  .get('/', async (c) => {
    // Membership lookups for the "Series" row on match/tournament detail pages.
    const matchId = c.req.query('match_id');
    if (matchId) return c.json({ memberships: await findSeriesForMatch(db, matchId) });
    const tournamentId = c.req.query('tournament_id');
    if (tournamentId) return c.json({ memberships: await findSeriesForTournament(db, tournamentId) });

    // status may be repeated (?status=a&status=b) or comma-separated (?status=a,b)
    const statuses = (c.req.queries('status') ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
    const limitParam = c.req.query('limit');
    const offsetParam = c.req.query('offset');
    const limit = limitParam ? Number.parseInt(limitParam, 10) : undefined;
    const offset = offsetParam ? Number.parseInt(offsetParam, 10) : undefined;
    if ((limit !== undefined && (!Number.isInteger(limit) || limit < 1)) || (offset !== undefined && (!Number.isInteger(offset) || offset < 0))) {
      throw HttpError.badRequest('limit must be a positive integer and offset a non-negative integer');
    }
    return c.json({ series: await listSeriesSummaries(db, { statuses, limit, offset }) });
  })

  .post('/', async (c) => {
    const body = await readJsonObject(c);
    const validationError = validateSeriesBody(body, false) ?? validateLayout(body.layout);
    if (validationError) throw HttpError.badRequest(validationError);
    // game / scoring-type / roster consistency is checked by the domain (400); the optional layout (stages and
    // placeholders of the create flow) is created in the same transaction
    const { layout, ...fields } = body;
    const id = await createSeriesWithLayout(db, { ...fields, name: (body.name as string).trim() } as unknown as CreateSeriesInput, layout as SeriesLayoutInput | undefined);
    return c.json({ id }, 201);
  })

  // ── entrants / stages / player search (before the /:seriesId routes), builder and playoff routers ──
  .route('/', seriesEntrantsRoutes)
  .route('/', seriesBuilderRoutes)
  .route('/', seriesPlayoffsRoutes)

  // ── one series ────────────────────────────────────────────────────────────
  .get('/:seriesId', async (c) => {
    const seriesId = c.req.param('seriesId');
    // Polled by the series page: 304 from one fingerprint query when nothing changed.
    return conditionalGet(c, await seriesPageFingerprint(seriesId), async () => {
      const series = await getSeriesSummary(db, seriesId);
      if (!series) throw HttpError.notFound('Series not found');
      return c.json({ series });
    });
  })

  .patch('/:seriesId', async (c) => {
    const seriesId = c.req.param('seriesId');
    const series = await getSeriesById(db, seriesId);
    if (!series) throw HttpError.notFound('Series not found');
    // Same rule as matches: once it is over, a series' details are fixed.
    if (series.status === 'complete' || series.status === 'cancelled') {
      throw HttpError.forbidden(`A ${series.status} series cannot be edited`);
    }
    const body = await readJsonObject(c);
    const validationError = validateSeriesBody(body, true);
    if (validationError) throw HttpError.badRequest(validationError);
    // A partial update can move only one end of the range, so check it against the stored value.
    const dateError = validateSeriesDates(
      body.start_date === undefined ? series.start_date : body.start_date,
      body.end_date === undefined ? series.end_date : body.end_date,
    );
    if (dateError) throw HttpError.badRequest(dateError);
    // Status changes must go through POST /transition, which validates the move is legal (e.g. can't jump from
    // 'created' straight to 'complete', can't un-complete a finished series). Silently dropping it here rather than
    // erroring keeps this endpoint usable for updating other fields in the same request.
    const { status: _status, ...editableFields } = body;
    await editSeries(db, seriesId, {
      ...editableFields,
      ...(typeof editableFields.name === 'string' ? { name: editableFields.name.trim() } : {}),
    } as unknown as UpdateSeriesInput);
    return c.json({ success: true });
  })

  .delete('/:seriesId', async (c) => {
    // Events go with the series through the FK cascade.
    if (!(await deleteSeries(db, c.req.param('seriesId')))) throw HttpError.notFound('Series not found');
    return c.json({ success: true });
  })

  .post('/:seriesId/transition', async (c) => {
    const seriesId = c.req.param('seriesId');
    if (!(await getSeriesById(db, seriesId))) throw HttpError.notFound('Series not found');

    const body = await readJsonObject(c);
    // `newStatus` matches the match / tournament transition routes; `status` is the original name and still works.
    const newStatus = body.newStatus ?? body.status;
    if (typeof newStatus !== 'string' || !VALID_STATUSES.includes(newStatus)) {
      throw HttpError.badRequest(`Invalid status. Must be one of: ${VALID_STATUSES.join(', ')}`);
    }

    // Validated and applied under the series row lock; follow-up work (Discord posts) commits with the change.
    return c.json({ series: await transitionSeries(db, seriesId, newStatus as SeriesStatus) });
  })

  .get('/:seriesId/standings', async (c) => {
    const view = c.req.query('view') ?? 'entrant';
    if (view !== 'entrant' && view !== 'individual') throw HttpError.badRequest('view must be "entrant" or "individual"');
    // scope: 'season' (default) or a stage id of this series (404 otherwise, from the domain)
    // Memoised per (series, scope, view) while nothing the standings read has changed (see standings-cache.ts): the page
    // re-polls every few seconds while a series runs.
    const seriesId = c.req.param('seriesId');
    const scope = c.req.query('scope') || 'season';
    const standings = await withStandingsCache(db, seriesId, `${scope}|${view}`, () => getSeriesStandingsResponse(db, seriesId, { scope, view }));
    if (!standings) throw HttpError.notFound('Series not found');
    return c.json(standings);
  })

  // ── events ────────────────────────────────────────────────────────────────
  .get('/:seriesId/events', async (c) => {
    const seriesId = c.req.param('seriesId');
    return conditionalGet(c, await seriesPageFingerprint(seriesId), async () => {
      if (!(await getSeriesById(db, seriesId))) throw HttpError.notFound('Series not found');
      return c.json({ events: await listSeriesEventDtos(db, seriesId) });
    });
  })

  .post('/:seriesId/events', async (c) => {
    const seriesId = c.req.param('seriesId');
    const series = await getSeriesById(db, seriesId);
    if (!series) throw HttpError.notFound('Series not found');
    if (series.status === 'complete' || series.status === 'cancelled') {
      throw HttpError.conflict(`Cannot modify events of a ${series.status} series`);
    }

    const body = await readJsonObject(c);
    const { event_type, match_id, tournament_id } = body;

    if (event_type !== 'match' && event_type !== 'tournament') throw HttpError.badRequest('event_type must be "match" or "tournament"');
    if (event_type === 'match' && (typeof match_id !== 'string' || !match_id)) throw HttpError.badRequest('match_id is required for match events');
    if (event_type === 'tournament' && (typeof tournament_id !== 'string' || !tournament_id)) throw HttpError.badRequest('tournament_id is required for tournament events');

    if (body.points_multiplier !== undefined) {
      const err = validatePointsMultiplier(body.points_multiplier);
      if (err) throw HttpError.badRequest(err);
    }
    if (body.event_order !== undefined) {
      const err = validateEventOrder(body.event_order);
      if (err) throw HttpError.badRequest(err);
    }
    if (body.event_date !== undefined && body.event_date !== null && typeof body.event_date !== 'string') {
      throw HttpError.badRequest('event_date must be a string');
    }
    if (typeof body.event_date === 'string' && Number.isNaN(Date.parse(body.event_date))) {
      throw HttpError.badRequest('event_date must be a valid date');
    }

    const placementError = validatePlacementFields(body);
    if (placementError) throw HttpError.badRequest(placementError);

    const input: AddSeriesEventInput = {
      event_type,
      // a contradictory body (e.g. match event with tournament_id) is surfaced as 400 by the target check
      match_id: match_id as string | undefined,
      tournament_id: tournament_id as string | undefined,
      event_order: body.event_order as number | undefined,
      event_date: (body.event_date as string | null | undefined) ?? undefined,
      points_multiplier: body.points_multiplier as number | undefined,
      stage_id: body.stage_id as string | null | undefined,
      role: body.role as AddSeriesEventInput['role'],
      week: body.week as number | null | undefined,
      counts_for_standings: body.counts_for_standings as boolean | undefined,
    };
    const id = await addSeriesEvent(db, seriesId, input);
    return c.json({ id }, 201);
  })

  /**
   * Edit an event: stage_id / week / event_date (placement) while the series is created, in registration or active;
   * points_multiplier, event_order (swaps with the event already holding that order), role and counts_for_standings
   * only before the series starts, because changing weights, order or what counts would silently rewrite standings
   * people have already seen.
   */
  .patch('/:seriesId/events/:eventId', async (c) => {
    const seriesId = c.req.param('seriesId');
    const eventId = c.req.param('eventId');
    const series = await getSeriesById(db, seriesId);
    if (!series) throw HttpError.notFound('Series not found');
    const lockedMessage = `Events can only be edited before the series starts (series is ${series.status})`;
    if (!PLACEMENT_EDITABLE.includes(series.status)) throw HttpError.conflict(lockedMessage);

    const body = await readJsonObject(c);

    const updates: UpdateSeriesEventInput = {};
    if (body.points_multiplier !== undefined) {
      const err = validatePointsMultiplier(body.points_multiplier);
      if (err) throw HttpError.badRequest(err);
      updates.points_multiplier = body.points_multiplier as number;
    }
    if (body.event_order !== undefined) {
      const err = validateEventOrder(body.event_order);
      if (err) throw HttpError.badRequest(err);
      updates.event_order = body.event_order as number;
    }
    if (body.event_date !== undefined) {
      if (body.event_date !== null && (typeof body.event_date !== 'string' || Number.isNaN(Date.parse(body.event_date)))) {
        throw HttpError.badRequest('event_date must be a valid date or null');
      }
      updates.event_date = body.event_date as string | null;
    }
    const placementError = validatePlacementFields(body);
    if (placementError) throw HttpError.badRequest(placementError);
    if (body.stage_id !== undefined) updates.stage_id = body.stage_id as string | null;
    if (body.role !== undefined) updates.role = body.role as UpdateSeriesEventInput['role'];
    if (body.week !== undefined) updates.week = body.week as number | null;
    if (body.counts_for_standings !== undefined) updates.counts_for_standings = body.counts_for_standings as boolean;
    if (Object.keys(updates).length === 0) {
      throw HttpError.badRequest('Nothing to update: send points_multiplier, event_order, event_date, stage_id, role, week and/or counts_for_standings');
    }

    const affectsStandings = STANDINGS_AFFECTING_FIELDS.some((f) => updates[f] !== undefined);
    if (affectsStandings && !STANDINGS_EDITABLE.includes(series.status)) throw HttpError.conflict(lockedMessage);

    // re-checked under the series row lock, so a concurrent status change cannot let an edit through
    const result = await updateSeriesEvent(db, seriesId, eventId, updates, {
      requireSeriesStatus: affectsStandings ? STANDINGS_EDITABLE : PLACEMENT_EDITABLE,
    });
    return c.json({ event: await getSeriesEventDto(db, seriesId, eventId), swapped_with: result.swappedWith ?? null });
  })

  .delete('/:seriesId/events/:eventId', async (c) => {
    const result = await removeSeriesEvent(db, c.req.param('seriesId'), c.req.param('eventId'));
    return c.json({ success: true, deleted_target: result.deleted_target });
  });
