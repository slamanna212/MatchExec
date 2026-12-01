/**
 * `/api/series/:id/entrants|stages` and `/api/series/players/search`: entrants, rosters, copying from a previous season,
 * CSV import, stages and the player search used by the roster editor. Thin handlers over `src/lib/series`.
 * Mounted from `series.ts` BEFORE the `/:seriesId` routes.
 */
import { Hono, type Context } from 'hono';
import { db } from '../../../lib/db';
import {
  ENTRANT_IMPORT_MAX_CHARS, SeriesError, addEntrantMember, copyEntrants, createEntrant, createStage, deleteEntrant, deleteStage, getEntrant, getSeriesById,
  getStage, importEntrants, listEntrants, previewEntrantImport, listStages, removeEntrantMember, searchPlayers, updateEntrant, updateEntrantMember, updateStage,
  validateEntrantBody, validateMemberBody, validateStageBody,
  type UpdateEntrantInput, type UpdateStageInput,
} from '@/lib/series';
import type { CopySeriesEntrantsInput, CreateSeriesEntrantInput, SeriesMemberRole, SeriesStageStatus } from '../../../shared/series-types';
import { DiscordBotService } from '../../../lib/discord-bot-service';
import { logger } from '@/lib/logger';
import { HttpError, readJsonObject } from '../http';

async function requireSeries(seriesId: string): Promise<void> {
  if (!(await getSeriesById(db, seriesId))) throw new SeriesError('Series not found', 404);
}

const str = (v: unknown): string | null | undefined => (v === undefined ? undefined : (v as string | null));

/** `{ csv: string }` body of the import routes; returns the CSV text (400 for a missing or oversized file). */
async function readCsvBody(c: Context): Promise<string> {
  const body = await readJsonObject(c);
  if (typeof body.csv !== 'string' || body.csv.trim() === '') throw HttpError.badRequest('csv must be a non-empty string');
  if (body.csv.length > ENTRANT_IMPORT_MAX_CHARS) throw HttpError.badRequest('The file is too large (at most 1 MB)');
  return body.csv;
}

export const seriesEntrantsRoutes = new Hono()
  // ── player search (registered before any /:seriesId route) ────────────────
  .get('/players/search', async (c) => {
    const q = c.req.query('q') ?? '';
    const limitParam = c.req.query('limit');
    const limit = limitParam ? Number.parseInt(limitParam, 10) : 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw HttpError.badRequest('limit must be an integer between 1 and 100');
    const known = await searchPlayers(db, q, limit);
    // Server members come from the bot; any failure just leaves the locally known players.
    let members: Awaited<ReturnType<DiscordBotService['searchGuildMembers']>> = [];
    if (q.trim() !== '' && c.req.query('guild') !== 'false') {
      try { members = await new DiscordBotService(db).searchGuildMembers(q.trim(), Math.min(limit, 25)); }
      catch (error) { logger.warning('Guild member search failed:', error); }
    }
    const seen = new Set(known.map((p) => p.discord_user_id ?? p.user_id));
    const guildPlayers = members
      .filter((m) => !seen.has(m.id))
      .map((m) => ({ user_id: m.id, discord_user_id: m.id, username: m.username, avatar_url: m.avatar_url }));
    const players = [...known, ...guildPlayers]
      .sort((a, b) => a.username.localeCompare(b.username, undefined, { sensitivity: 'base' }))
      .slice(0, limit);
    return c.json({ players });
  })

  // ── entrants ──────────────────────────────────────────────────────────────
  .get('/:seriesId/entrants', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    return c.json({ entrants: await listEntrants(db, seriesId, { includeLeft: c.req.query('include_left') === 'true' }) });
  })

  // before /:seriesId/entrants/:entrantId so "copy" is never read as an entrant id
  .post('/:seriesId/entrants/copy', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    if (typeof body.from_series_id !== 'string' || body.from_series_id === '') throw HttpError.badRequest('from_series_id is required');
    if (body.entrant_ids !== undefined && (!Array.isArray(body.entrant_ids) || !body.entrant_ids.every((i) => typeof i === 'string'))) {
      throw HttpError.badRequest('entrant_ids must be an array of ids');
    }
    if (body.include_members !== undefined && typeof body.include_members !== 'boolean') throw HttpError.badRequest('include_members must be a boolean');
    const result = await copyEntrants(db, seriesId, body as unknown as CopySeriesEntrantsInput);
    return c.json({ entrants: result.entrants, skipped: result.skipped }, 201);
  })

  // CSV import: body { csv }. Preview is read-only; import applies everything or nothing (400 + preview on errors).
  .post('/:seriesId/entrants/import/preview', async (c) => {
    const csv = await readCsvBody(c);
    if (typeof csv !== 'string') return csv;
    return c.json({ preview: await previewEntrantImport(db, c.req.param('seriesId'), csv) });
  })

  .post('/:seriesId/entrants/import', async (c) => {
    const csv = await readCsvBody(c);
    if (typeof csv !== 'string') return csv;
    const outcome = await importEntrants(db, c.req.param('seriesId'), csv);
    if (!outcome.ok) {
      const first = outcome.preview.issues.find((i) => i.level === 'error');
      return c.json({ error: first ? `${first.line ? `Line ${first.line}: ` : ''}${first.message}` : 'The CSV has errors', preview: outcome.preview }, 400);
    }
    return c.json({ result: outcome.result, preview: outcome.preview }, 201);
  })

  .post('/:seriesId/entrants', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const err = validateEntrantBody(body, false);
    if (err) throw HttpError.badRequest(err);
    const id = await createEntrant(db, seriesId, body as unknown as CreateSeriesEntrantInput);
    return c.json({ entrant: await getEntrant(db, seriesId, id) }, 201);
  })

  .patch('/:seriesId/entrants/:entrantId', async (c) => {
    const { seriesId, entrantId } = c.req.param();
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const err = validateEntrantBody(body, true);
    if (err) throw HttpError.badRequest(err);
    const updates: UpdateEntrantInput = {
      name: body.name as string | undefined, tag: str(body.tag), color: str(body.color), logo_url: str(body.logo_url),
      division: str(body.division), seed: body.seed as number | null | undefined, status: body.status as UpdateEntrantInput['status'],
    };
    if (Object.values(updates).every((v) => v === undefined)) throw HttpError.badRequest('Nothing to update');
    return c.json({ entrant: await updateEntrant(db, seriesId, entrantId, updates) });
  })

  .delete('/:seriesId/entrants/:entrantId', async (c) => {
    const { seriesId, entrantId } = c.req.param();
    await requireSeries(seriesId);
    await deleteEntrant(db, seriesId, entrantId);
    return c.json({ success: true });
  })

  // ── members ───────────────────────────────────────────────────────────────
  .post('/:seriesId/entrants/:entrantId/members', async (c) => {
    const { seriesId, entrantId } = c.req.param();
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const err = validateMemberBody(body, false);
    if (err) throw HttpError.badRequest(err);
    const member = await addEntrantMember(db, seriesId, entrantId, body as unknown as NonNullable<CreateSeriesEntrantInput['members']>[number]);
    return c.json({ member }, 201);
  })

  .patch('/:seriesId/entrants/:entrantId/members/:memberId', async (c) => {
    const { seriesId, entrantId, memberId } = c.req.param();
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const err = validateMemberBody(body, true);
    if (err) throw HttpError.badRequest(err);
    if (body.role === undefined && body.username === undefined) throw HttpError.badRequest('Nothing to update: send role and/or username');
    const member = await updateEntrantMember(db, seriesId, entrantId, memberId, {
      role: body.role as SeriesMemberRole | undefined, username: body.username as string | undefined,
    });
    return c.json({ member });
  })

  .delete('/:seriesId/entrants/:entrantId/members/:memberId', async (c) => {
    const { seriesId, entrantId, memberId } = c.req.param();
    await requireSeries(seriesId);
    await removeEntrantMember(db, seriesId, entrantId, memberId);
    return c.json({ success: true });
  })

  // ── stages ────────────────────────────────────────────────────────────────
  .get('/:seriesId/stages', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    return c.json({ stages: await listStages(db, seriesId) });
  })

  .post('/:seriesId/stages', async (c) => {
    const seriesId = c.req.param('seriesId');
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const err = validateStageBody(body, false);
    if (err) throw HttpError.badRequest(err);
    const stage = await createStage(db, seriesId, {
      name: body.name as string, stage_order: body.stage_order as number | undefined,
      counts_toward_season: body.counts_toward_season as boolean | undefined,
      scoring_config: body.scoring_config as UpdateStageInput['scoring_config'], status: body.status as SeriesStageStatus | undefined,
    });
    return c.json({ stage }, 201);
  })

  .patch('/:seriesId/stages/:stageId', async (c) => {
    const { seriesId, stageId } = c.req.param();
    await requireSeries(seriesId);
    const body = await readJsonObject(c);
    const err = validateStageBody(body, true);
    if (err) throw HttpError.badRequest(err);
    const updates: UpdateStageInput = {
      name: body.name as string | undefined, stage_order: body.stage_order as number | undefined,
      counts_toward_season: body.counts_toward_season as boolean | undefined,
      scoring_config: body.scoring_config as UpdateStageInput['scoring_config'], status: body.status as SeriesStageStatus | undefined,
    };
    if (Object.values(updates).every((v) => v === undefined)) throw HttpError.badRequest('Nothing to update');
    return c.json({ stage: await updateStage(db, seriesId, stageId, updates) });
  })

  .delete('/:seriesId/stages/:stageId', async (c) => {
    const { seriesId, stageId } = c.req.param();
    await requireSeries(seriesId);
    if (!(await getStage(db, seriesId, stageId))) throw HttpError.notFound('Stage not found in this series');
    await deleteStage(db, seriesId, stageId);
    return c.json({ success: true });
  });
