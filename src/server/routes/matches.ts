/** `/api/matches/**` (matches, teams, participants, games, results, transitions, reminders, setup). Thin handlers over `src/lib/matches`. */
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../../../lib/db';
import { discordMatchMessages } from '../../../lib/db/schema';
import { logger } from '@/lib/logger';
import { MATCH_FLOW_STEPS } from '@/shared/types';
import { enqueueDeletion, enqueueMatchEdit } from '@/lib/discord-queues';
import { processMatchAnnouncements } from '@/lib/reminder-helpers';
import { validateMaxLength, validateNumberRange, validateEnum } from '@/lib/utils/validation';
import { logFeedEvent, removeFeedEvents, MATCH_ACTION_EVENTS } from '@/lib/feed-helpers';
import {
  GameAlreadyScoredError, setMatchTeamLogo, assignTeams, createMatchFromRequest,
  deleteMatch, getGameResult, getMapCodes, getMapNotes, getMatch, getMatchDetail, getMatchEditContext,
  getMatchGameInMatch, getMatchGames, getMatchGamesWithResults, getMatchResult, getMatchScoringType, getMatchTeams, getMatchWithGame,
  getMatchListFingerprint, listMatches, listParticipantDtos, listParticipantIds, listSetupParticipants,
  matchExists, saveMapNote, saveSetup, setMapCodes, submitGameResult, transitionMatch, updateMatchDetails, validateMatchRequest,
  getOverallMatchScore, resolveWinnerEntity, isKnownStatus, resolveModeFromMaps, type MatchRequestBody,
} from '@/lib/matches';
import { getModeScoringType } from '@/lib/games';
import { getSuggestedPositions } from '@/lib/stats';
import { deleteBlob, deleteBlobsFor } from '../../../lib/storage';
import { HttpError, assertValid, conditionalGet, etagMatches, idParam, optionalDate, readJsonObject, uploadPathOrNull } from '../http';
import { getMatchDetailFingerprint } from '@/lib/matches/fingerprint';

const RULES_VALUES = ['casual', 'competitive'] as const;

/** The match fields the dashboards read, plus the derived booleans. */
function matchDto<T extends { map_codes_supported?: boolean | null; maps?: unknown; map_codes?: unknown }>(m: T) {
  return { ...m, maps: m.maps ?? [], map_codes: m.map_codes ?? {}, map_codes_supported: Boolean(m.map_codes_supported) };
}

async function requireGameInMatch(matchId: string, gameId: string): Promise<void> {
  if (!(await getMatchGameInMatch(db, matchId, gameId))) throw HttpError.notFound('Game not found for this match');
}

export const matches = new Hono()
  // ── list / create ─────────────────────────────────────────────────────────
  .get('/', async (c) => {
    // status may be repeated (?status=a&status=b) or comma-separated (?status=a,b)
    const statuses = (c.req.queries('status') ?? []).flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
    const limitParam = c.req.query('limit');
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : null;
    const limit = parsedLimit === null || Number.isNaN(parsedLimit) ? null : parsedLimit;
    const offset = Number.parseInt(c.req.query('offset') ?? '0', 10) || 0;
    const opts = { statuses, excludeTournament: c.req.query('exclude_tournament') === 'true', limit, offset };

    if (limit === null) {
      // Polling path: a cheap fingerprint query decides 304 before the list query runs.
      const etag = `"${await getMatchListFingerprint(db, opts)}"`;
      if (etagMatches(c.req.header('if-none-match'), etag)) return new Response(null, { status: 304, headers: { ETag: etag } });
      const rows = await listMatches(db, opts);
      c.header('ETag', etag);
      return c.json(rows);
    }

    const rows = await listMatches(db, opts);
    // Paged (history) requests are never answered with 304; the ETag only lets the client notice a changed first page.
    const maxUpdatedAt = rows.reduce((max, m) => Math.max(max, m.updated_at.getTime()), 0);
    const totalParticipants = rows.reduce((sum, m) => sum + (m.participant_count || 0), 0);
    const seriesLinks = rows.reduce((sum, m) => sum + m.series.length, 0);
    c.header('ETag', `"${rows.length}:${maxUpdatedAt}:${totalParticipants}:${seriesLinks}"`);
    return c.json(rows);
  })
  .post('/', async (c) => {
    const input = (await readJsonObject(c)) as MatchRequestBody;
    const validation = validateMatchRequest(input);
    if (!validation.valid) throw HttpError.badRequest(validation.error!);

    const created = await createMatchFromRequest(db, input);
    if ('error' in created) throw HttpError.badRequest(created.error);
    const { match } = created;
    logger.debug(`Match created in "created" status: ${input.name}`);
    await logFeedEvent({
      eventType: 'match_created', priority: 3, title: 'Match Created', description: `"${input.name}" is ready for setup`,
      matchId: match.id, metadata: { gameName: match.game_name },
    });
    return c.json(matchDto(match), 201);
  })

  // ── one match ─────────────────────────────────────────────────────────────
  .get('/:matchId', async (c) => {
    const matchId = idParam(c, 'matchId');
    // Polled by the match page: 304 from one fingerprint query when nothing changed.
    return conditionalGet(c, await getMatchDetailFingerprint(db, matchId), async () => {
      const match = await getMatchDetail(db, matchId);
      if (!match) throw HttpError.notFound('Match not found');
      return c.json({
        ...matchDto(match),
        // NULL (non-tournament match) -> true
        tournament_allow_match_editing: match.tournament_allow_match_editing !== false,
        scoring_type: match.scoring_type ?? 'Normal',
        setup_components: match.setup_components ?? null,
      });
    });
  })
  .put('/:matchId', async (c) => {
    const matchId = idParam(c, 'matchId');
    const existing = await getMatchEditContext(db, matchId);
    if (!existing) throw HttpError.notFound('Match not found');
    if (['battle', 'complete', 'cancelled'].includes(existing.status)) throw HttpError.forbidden('Match cannot be edited once it has started');
    if (existing.tournament_allow_match_editing === false) throw HttpError.forbidden('Match editing is disabled for this tournament');

    const b = await readJsonObject<{
      name: unknown; description: string; startDate: string; rules: string; rounds: number; livestreamLink: string;
      maps: unknown; statsEnabled: unknown; playerNotifications: unknown;
    }>(c);
    const { name, description, startDate, rules, rounds, livestreamLink, maps, statsEnabled, playerNotifications } = b;
    if (!name || typeof name !== 'string' || name.trim() === '') throw HttpError.badRequest('Name is required');
    assertValid(
      validateMaxLength(name, 255, 'name'), validateMaxLength(description, 1000, 'description'),
      validateMaxLength(livestreamLink, 500, 'livestreamLink'), validateEnum(rules, RULES_VALUES, 'rules'), validateNumberRange(rounds, 1, 9, 'rounds'),
    );
    const start = optionalDate(startDate, 'startDate');

    // Maps are checked like they are at creation: they must exist for the game and share one scoring type, and that
    // type must be the match's own (its teams / setup were built for it).
    let modeId: string | null = null;
    const mapList = Array.isArray(maps) ? (maps as string[]) : null;
    if (mapList && mapList.length > 0) {
      const resolved = await resolveModeFromMaps(db, existing.game_id, mapList);
      if (resolved.error) throw HttpError.badRequest(resolved.error);
      modeId = resolved.modeId;
      if (modeId) {
        const current = await getMatchScoringType(db, matchId);
        const next = (await getModeScoringType(db, existing.game_id, modeId)) ?? 'Normal';
        if (next !== current) throw HttpError.badRequest(`Maps must use the same scoring type as the match (${current}), not ${next}`);
      }
    }

    const updated = await db.transaction(async (tx) => {
      const ok = await updateMatchDetails(tx, matchId, {
        name: name.trim(), description, startDate: start, rules, rounds, livestreamLink,
        maps: mapList, modeId, statsEnabled: !!statsEnabled, playerNotifications: playerNotifications !== false,
      } as Parameters<typeof updateMatchDetails>[2]);
      if (!ok) return false;
      // Queue the Discord embed update in the same transaction when an announcement message exists.
      const [announcement] = await tx.select({ id: discordMatchMessages.id }).from(discordMatchMessages)
        .where(and(eq(discordMatchMessages.match_id, matchId), eq(discordMatchMessages.message_type, 'announcement'))).limit(1);
      if (announcement) await enqueueMatchEdit(tx, matchId);
      return true;
    });
    if (!updated) throw HttpError.notFound('Match not found');

    const match = await getMatchWithGame(db, matchId);
    if (!match) throw HttpError.notFound('Match not found');
    return c.json(matchDto(match));
  })
  .delete('/:matchId', async (c) => {
    const matchId = idParam(c, 'matchId');
    const existing = await getMatch(db, matchId);
    if (!existing) throw HttpError.notFound('Match not found');

    // Queue Discord message deletion in the same transaction as the delete (the bot reads the message rows after the
    // match is gone). Child rows cascade; voice cleanup is scheduled durably before removing the match.
    await db.transaction(async (tx) => {
      await enqueueDeletion(tx, matchId);
      // Action items for the match go first: once the row is gone the feed's FK clears match_id and they could no longer be found
      await removeFeedEvents(tx, matchId, MATCH_ACTION_EVENTS);
      await deleteMatch(tx, matchId);
      // Uploaded files go with the match: its scorecard / stat images and the event image
      await deleteBlobsFor(tx, { type: 'match', id: matchId });
      if (existing.event_image_url) await deleteBlob(tx, existing.event_image_url);
    });

    return c.json({ success: true });
  })

  // ── transition / teams / setup ────────────────────────────────────────────
  .post('/:matchId/transition', async (c) => {
    const matchId = idParam(c, 'matchId');
    const { newStatus, force } = await readJsonObject<{ newStatus: string; force: unknown }>(c);
    if (!newStatus || !MATCH_FLOW_STEPS[newStatus as keyof typeof MATCH_FLOW_STEPS] || !isKnownStatus(newStatus)) {
      throw HttpError.badRequest('Invalid status provided');
    }
    await transitionMatch(matchId, newStatus, { force: !!force }); // MatchTransitionError carries its own status
    const updated = await getMatchDetail(db, matchId);
    const winnerEntity = await resolveWinnerEntity(db, matchId);
    return c.json({
      ...(updated ?? {}),
      winner_entity_type: winnerEntity.type,
      maps: updated?.maps ?? [],
      map_codes: updated?.map_codes ?? {},
      map_codes_supported: Boolean(updated?.map_codes_supported),
      tournament_allow_match_editing: updated?.tournament_allow_match_editing !== false,
    });
  })
  .post('/:matchId/assign-teams', async (c) => {
    const matchId = idParam(c, 'matchId');
    const b = await readJsonObject<{ teamAssignments: unknown; teamVoiceChannels: unknown; blueTeamVoiceChannel: unknown; redTeamVoiceChannel: unknown }>(c);
    if (!b.teamAssignments || !Array.isArray(b.teamAssignments)) throw HttpError.badRequest('Invalid team assignments data');
    await assignTeams(matchId, {
      teamAssignments: b.teamAssignments,
      teamVoiceChannels: 'teamVoiceChannels' in b && Array.isArray(b.teamVoiceChannels) ? b.teamVoiceChannels : undefined,
      blueTeamVoiceChannel: 'blueTeamVoiceChannel' in b ? b.blueTeamVoiceChannel : undefined,
      redTeamVoiceChannel: 'redTeamVoiceChannel' in b ? b.redTeamVoiceChannel : undefined,
    } as Parameters<typeof assignTeams>[1]);
    return c.json({ success: true });
  })
  .get('/:matchId/teams', async (c) => {
    const matchId = idParam(c, 'matchId');
    // Read-only: teams are created by the assign transition (and by series / tournament match creation), never by a GET.
    return c.json({ teams: await getMatchTeams(db, matchId) });
  })
  .put('/:matchId/teams/:teamId/logo', async (c) => {
    const matchId = idParam(c, 'matchId');
    const teamId = idParam(c, 'teamId');
    const { logo_url } = await readJsonObject<{ logo_url: unknown }>(c);
    await setMatchTeamLogo(db, matchId, teamId, uploadPathOrNull(logo_url)); // TeamAssignmentError -> 404
    return c.json({ success: true });
  })
  .get('/:matchId/setup', async (c) => {
    const matchId = idParam(c, 'matchId');
    if (!(await matchExists(db, matchId))) throw HttpError.notFound('Match not found');
    return c.json({ participants: await listSetupParticipants(db, matchId) });
  })
  .put('/:matchId/setup', async (c) => {
    const matchId = idParam(c, 'matchId');
    const { gridOrder, qualifyingTimes } = await readJsonObject<{ gridOrder: unknown; qualifyingTimes: unknown }>(c);
    if (gridOrder === undefined && qualifyingTimes === undefined) throw HttpError.badRequest('Nothing to save');
    const match = await getMatch(db, matchId);
    if (!match) throw HttpError.notFound('Match not found');
    if (match.status !== 'gather' && match.status !== 'assign') {
      throw HttpError.conflict(`Setup can only be changed while the match is in gather or assign (current: ${match.status})`);
    }
    const valid = await listParticipantIds(db, matchId);
    if (gridOrder !== undefined) {
      if (!Array.isArray(gridOrder) || gridOrder.some((id) => typeof id !== 'string')) throw HttpError.badRequest('gridOrder must be an array of participant ids');
      if (new Set(gridOrder).size !== gridOrder.length) throw HttpError.badRequest('gridOrder contains duplicate participant ids');
      if (gridOrder.some((id: string) => !valid.has(id))) throw HttpError.badRequest('gridOrder contains participants that do not belong to this match');
    }
    if (qualifyingTimes !== undefined) {
      if (qualifyingTimes === null || typeof qualifyingTimes !== 'object' || Array.isArray(qualifyingTimes)) {
        throw HttpError.badRequest('qualifyingTimes must be an object keyed by participant id');
      }
      for (const [id, ms] of Object.entries(qualifyingTimes as Record<string, unknown>)) {
        if (!valid.has(id)) throw HttpError.badRequest('qualifyingTimes contains participants that do not belong to this match');
        if (ms !== null && (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0)) throw HttpError.badRequest('qualifyingTimes values must be non-negative numbers or null');
      }
    }
    await saveSetup(db, matchId, { gridOrder, qualifyingTimes } as Parameters<typeof saveSetup>[2]); // SetupStatusError -> 409
    return c.json({ success: true });
  })

  // ── participants / reminders ──────────────────────────────────────────────
  .get('/:matchId/participants', async (c) => {
    const matchId = idParam(c, 'matchId');
    // Polled by the match page (the signup form config is a file shipped with the image, so it only changes on upgrade).
    return conditionalGet(c, await getMatchDetailFingerprint(db, matchId), async () => {
      const match = await getMatch(db, matchId);
      if (!match) throw HttpError.notFound('Match not found');
      const participants = await listParticipantDtos(db, matchId);

      let signupConfig = null;
      try {
        if (/^[a-z0-9_-]+$/i.test(match.game_id)) { // prevent path traversal
          const signupPath = path.join(process.cwd(), 'data', 'games', match.game_id, 'signup.json');
          if (await access(signupPath).then(() => true).catch(() => false)) signupConfig = JSON.parse(await readFile(signupPath, 'utf8'));
        }
      } catch {
        logger.debug('No signup form config found for game:', match.game_id);
      }
      return c.json({ participants, signupConfig });
    });
  })
  .get('/:matchId/reminders', async (c) => {
    const matchId = idParam(c, 'matchId');
    const match = await getMatch(db, matchId);
    if (!match) throw HttpError.notFound('Match not found');
    let reminders: Awaited<ReturnType<typeof processMatchAnnouncements>> = [];
    if (match.start_date && match.announcements) {
      try {
        reminders = await processMatchAnnouncements(db, matchId, match.announcements, match.start_date.toISOString(), new Date().toISOString());
      } catch (parseError) {
        logger.error('Error parsing match announcements:', parseError);
      }
    }
    reminders.sort((a, b) => new Date(b.reminder_time).getTime() - new Date(a.reminder_time).getTime()); // newest first
    return c.json({
      match: { id: match.id, name: match.name, start_date: match.start_date, player_notifications: Boolean(match.player_notifications), status: match.status },
      reminders,
      reminderCount: reminders.length,
    });
  })

  // ── maps ──────────────────────────────────────────────────────────────────
  .post('/:matchId/map-codes', async (c) => {
    const matchId = idParam(c, 'matchId');
    const { mapCodes } = await readJsonObject<{ mapCodes: unknown }>(c);
    if (!mapCodes || typeof mapCodes !== 'object') throw HttpError.badRequest('Invalid map codes data');
    for (const [mapId, code] of Object.entries(mapCodes)) {
      if (typeof code !== 'string' || [...code].length > 24) throw HttpError.badRequest(`Map code for ${mapId} must be a string with max 24 characters`);
    }
    if (!(await setMapCodes(db, matchId, mapCodes as Record<string, string>))) throw HttpError.notFound('Match not found');
    return c.json({ success: true, mapCodes });
  })
  .get('/:matchId/map-codes', async (c) => {
    const mapCodes = await getMapCodes(db, idParam(c, 'matchId'));
    if (!mapCodes) throw HttpError.notFound('Match not found');
    return c.json({ mapCodes });
  })
  .post('/:matchId/map-notes', async (c) => {
    const matchId = idParam(c, 'matchId');
    const { mapId, note } = await readJsonObject<{ mapId: string; note: unknown }>(c);
    if (!mapId) throw HttpError.badRequest('Map ID is required');
    if (typeof note === 'string' && note.length > 64) throw HttpError.badRequest('note must be 64 characters or fewer');
    if (!(await matchExists(db, matchId))) throw HttpError.notFound('Match not found');
    await saveMapNote(db, matchId, mapId, typeof note === 'string' ? note : '');
    return c.json({ success: true, note });
  })
  .get('/:matchId/map-notes', async (c) => {
    return c.json({ notes: await getMapNotes(db, idParam(c, 'matchId')) });
  })

  // ── games / results / scores ──────────────────────────────────────────────
  .get('/:matchId/games', async (c) => {
    const matchId = idParam(c, 'matchId');
    // Read-only: games are created when the match is created / started (initializeMatchGames), never by a GET.
    return conditionalGet(c, await getMatchDetailFingerprint(db, matchId), async () => {
      return c.json({ success: true, games: await getMatchGames(db, matchId) });
    });
  })
  .get('/:matchId/games-with-results', async (c) => {
    return c.json({ games: await getMatchGamesWithResults(db, idParam(c, 'matchId')) });
  })
  .get('/:matchId/overall-score', async (c) => {
    return c.json(await getOverallMatchScore(db, idParam(c, 'matchId')));
  })
  .get('/:matchId/games/:gameId/result', async (c) => {
    const matchId = idParam(c, 'matchId');
    const gameId = idParam(c, 'gameId');
    await requireGameInMatch(matchId, gameId);
    // Typed GameResult from the placements; the MatchResult shape is the fallback for legacy callers.
    const typed = await getGameResult(db, gameId);
    if (typed) return c.json(typed);
    const result = await getMatchResult(db, gameId);
    if (!result) throw HttpError.notFound('No result found for this game');
    return c.json(result);
  })
  .post('/:matchId/games/:gameId/result', async (c) => {
    const matchId = idParam(c, 'matchId');
    const gameId = idParam(c, 'gameId');
    const b = await readJsonObject(c);
    // Cheap body-vs-route ID checks first (before any DB access).
    if (b.matchId !== undefined && b.matchId !== matchId) throw HttpError.badRequest('Match ID mismatch');
    if (b.gameId !== undefined && b.gameId !== gameId) throw HttpError.badRequest('Game ID mismatch');
    try {
      const message = await submitGameResult(matchId, gameId, b as never); // ResultError carries its own status
      return c.json({ success: true, message });
    } catch (error) {
      if (error instanceof GameAlreadyScoredError) {
        throw HttpError.conflict('This map was scored by someone else just now; pass rescore: true to correct its result');
      }
      throw error;
    }
  })
  .get('/:matchId/games/:gameId/suggested-positions', async (c) => {
    const matchId = idParam(c, 'matchId');
    const gameId = idParam(c, 'gameId');
    await requireGameInMatch(matchId, gameId);
    return c.json({ suggestions: await getSuggestedPositions(db, matchId, gameId) });
  });
