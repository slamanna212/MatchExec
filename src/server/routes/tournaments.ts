/** `/api/tournaments/**` (tournaments, teams, participants, bracket generation / progression, standings). Thin handlers over `src/lib/tournaments`. */
import { Hono } from 'hono';
import { and, eq } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { tournamentTeams } from '../../../lib/db/schema';
import type { PositionScoringConfig } from '../../../lib/db/schema/types';
import { logger } from '@/lib/logger';
import { enqueueDeletion } from '@/lib/discord-queues';
import { MATCH_ACTION_EVENTS, logFeedEvent, removeFeedEvents } from '@/lib/feed-helpers';
import { getMode, getModeScoringType } from '@/lib/games';
import { validateEnum, validateMaxLength, validateNumberRange, validatePositionScoringOverrideJson } from '@/lib/utils/validation';
import {
  TournamentError, assignTeamMembers, createTeam, createTournament, deleteTeam, deleteTournament, generateTournamentMatches, getBracketStandings,
  getCumulativeStandings, getLeaderboardBreakdown, getTournament, getTournamentDetail, getTournamentEventImage, getTournamentWithGame,
  getProgressHint, getTournamentListFingerprint, hasActiveMatches, listBracketMatches, listParticipants, listTeamsWithMembers, listTournamentMatchesIds, listTournaments, lockTournament,
  progressTournament, setTeamLogo, transitionTournament, updateTournamentDetails, type BracketAssignment, type CreateTournamentInput, type TeamAssignmentInput,
  type UpdateTournamentInput,
} from '@/lib/tournaments';
import { deleteBlob, deleteBlobsFor } from '../../../lib/storage';
import { HttpError, assertValid, conditionalGet, etagMatches, idParam, optionalDate, readJsonObject, readOptionalJsonObject, uploadPathOrNull } from '../http';
import { getTournamentDetailFingerprint } from '@/lib/tournaments/fingerprint';

const RULESET_VALUES = ['casual', 'competitive'] as const;
const FORMATS = ['single-elimination', 'double-elimination', 'cumulative-points'] as const;

/** `positionScoringOverride` arrives as a JSON string (old contract) or an object. */
function overrideToString(raw: unknown): unknown {
  return raw !== null && typeof raw === 'object' ? JSON.stringify(raw) : raw;
}
function parseOverride(raw: unknown): PositionScoringConfig | null {
  const s = overrideToString(raw);
  return typeof s === 'string' && s !== '' ? (JSON.parse(s) as PositionScoringConfig) : null;
}

interface TournamentBody {
  name: string;
  description?: string;
  gameId: string;
  gameModeId: string;
  format: string;
  startDate?: string;
  startTime?: string;
  roundsPerMatch: number;
  ruleset?: string;
  maxParticipants?: number;
  eventImageUrl?: string;
  allowPlayerTeamSelection?: boolean;
  allowDiscordTeamCreation?: boolean;
  allowMatchEditing?: boolean;
  statsEnabled?: boolean;
  announcements?: CreateTournamentInput['announcements'];
  playerNotifications?: boolean;
  livestreamLink?: string;
  positionScoringOverride?: unknown;
}

function validateTournamentBody(body: Partial<TournamentBody>): string | null {
  if (!body.name || !body.gameId || !body.gameModeId || !body.format || !body.roundsPerMatch) {
    return 'Missing required fields: name, gameId, gameModeId, format, and roundsPerMatch';
  }
  if (!(FORMATS as readonly string[]).includes(body.format)) {
    return 'Invalid format. Must be single-elimination, double-elimination, or cumulative-points';
  }
  for (const check of [
    validateMaxLength(body.name, 255, 'name'),
    validateMaxLength(body.description, 1000, 'description'),
    validateEnum(body.ruleset, RULESET_VALUES, 'ruleset'),
    validateNumberRange(body.roundsPerMatch, 1, 9, 'roundsPerMatch'),
    validateNumberRange(body.maxParticipants, 4, 256, 'maxParticipants'),
  ]) {
    if (!check.valid) return check.error ?? 'Invalid request';
  }
  return validatePositionScoringOverrideJson(overrideToString(body.positionScoringOverride));
}

async function validateGameModeId(gameId: string, gameModeId: string): Promise<string | null> {
  if (gameId === 'overwatch2' && gameModeId.startsWith('ow2-')) {
    return gameModeId === 'ow2-5v5' || gameModeId === 'ow2-6v6' ? null : 'Invalid Overwatch 2 team size option';
  }
  const mode = await getMode(db, gameId, gameModeId);
  return mode ? null : 'Invalid game mode ID or game mode does not belong to the selected game';
}

/**
 * Cross-check the chosen format against the mode's scoring_type: bracket formats only make sense for Normal (team vs
 * team) modes; FFA/Position modes only support cumulative-points.
 */
async function validateFormatMatchesScoringType(gameId: string, gameModeId: string, format: string): Promise<string | null> {
  const scoringType = gameId === 'overwatch2' && gameModeId.startsWith('ow2-') ? 'Normal' : ((await getModeScoringType(db, gameId, gameModeId)) ?? 'Normal');
  const isBracketFormat = format === 'single-elimination' || format === 'double-elimination';
  if (scoringType === 'Normal' && !isBracketFormat) return 'Normal (team vs team) modes require single-elimination or double-elimination format';
  if (scoringType !== 'Normal' && isBracketFormat) return `${scoringType} modes don't support brackets — use cumulative-points format`;
  return null;
}

export const tournaments = new Hono()
  // ── list / create ─────────────────────────────────────────────────────────
  .get('/', async (c) => {
    const limitParam = c.req.query('limit');
    const limit = limitParam ? Number.parseInt(limitParam, 10) : null;
    const offset = Number.parseInt(c.req.query('offset') ?? '0', 10) || 0;
    const opts = { status: c.req.query('status'), limit: Number.isNaN(limit) ? null : limit, offset };

    if (opts.limit === null) {
      // Polling path: a cheap fingerprint query decides 304 before the list query runs.
      const etag = `"${await getTournamentListFingerprint(db, opts)}"`;
      if (etagMatches(c.req.header('if-none-match'), etag)) return new Response(null, { status: 304, headers: { ETag: etag } });
      const rows = await listTournaments(db, opts);
      c.header('ETag', etag);
      return c.json(rows);
    }

    const rows = await listTournaments(db, opts);
    const maxUpdatedAt = rows.reduce((max, t) => Math.max(max, t.updated_at.getTime()), 0);
    const seriesLinks = rows.reduce((sum, t) => sum + t.series.length, 0);
    c.header('ETag', `"${rows.length}:${maxUpdatedAt}:${seriesLinks}"`);
    return c.json(rows);
  })
  .post('/', async (c) => {
    const body = (await readJsonObject(c)) as TournamentBody;
    const validationError = validateTournamentBody(body);
    if (validationError) throw HttpError.badRequest(validationError);

    const gameModeError = await validateGameModeId(body.gameId, body.gameModeId);
    if (gameModeError) throw HttpError.badRequest(gameModeError);
    const formatError = await validateFormatMatchesScoringType(body.gameId, body.gameModeId, body.format);
    if (formatError) throw HttpError.badRequest(formatError);

    const created = await createTournament(db, {
      name: body.name,
      description: body.description,
      gameId: body.gameId,
      gameModeId: body.gameModeId,
      format: body.format as CreateTournamentInput['format'],
      roundsPerMatch: Number(body.roundsPerMatch),
      ruleset: body.ruleset,
      maxParticipants: body.maxParticipants ? Number(body.maxParticipants) : null,
      startDate: optionalDate(body.startDate, 'startDate'),
      startTime: optionalDate(body.startTime, 'startTime'),
      eventImageUrl: body.eventImageUrl,
      allowPlayerTeamSelection: body.allowPlayerTeamSelection,
      allowDiscordTeamCreation: body.allowDiscordTeamCreation,
      allowMatchEditing: body.allowMatchEditing,
      statsEnabled: body.statsEnabled,
      announcements: body.announcements,
      playerNotifications: body.playerNotifications,
      livestreamLink: body.livestreamLink,
      positionScoringOverride: parseOverride(body.positionScoringOverride),
    });
    logger.debug(`Tournament created in "created" status: ${body.name}`);
    await logFeedEvent({
      eventType: 'tournament_created', priority: 3, title: 'Tournament Created', description: `"${body.name}" is ready for setup`,
      tournamentId: created.id, metadata: { format: body.format },
    });
    return c.json(created, 201);
  })

  // ── one tournament ────────────────────────────────────────────────────────
  .get('/:tournamentId', async (c) => {
    const id = idParam(c, 'tournamentId');
    // Polled by the tournament page: 304 from one fingerprint query when nothing changed.
    return conditionalGet(c, await getTournamentDetailFingerprint(db, id), async () => {
      const tournament = await getTournamentDetail(db, id);
      if (!tournament) throw HttpError.notFound('Tournament not found');
      const teams = await listTeamsWithMembers(db, id, { withAvatars: true });
      // What the "next round" action would do right now (null unless the tournament is running).
      const progress_hint = await getProgressHint(db, { id, status: tournament.status, format: tournament.format });
      return c.json({ ...tournament, teams, progress_hint });
    });
  })
  .put('/:tournamentId', async (c) => {
    const id = idParam(c, 'tournamentId');
    const existing = await getTournament(db, id);
    if (!existing) throw HttpError.notFound('Tournament not found');
    // Same rule as matches: once it is over, a tournament's details are fixed.
    if (existing.status === 'complete' || existing.status === 'cancelled') {
      throw HttpError.forbidden(`A ${existing.status} tournament cannot be edited`);
    }

    const body = await readJsonObject<Record<string, any>>(c);
    assertValid(
      validateMaxLength(body.name, 255, 'name'),
      validateMaxLength(body.description, 1000, 'description'),
      validateMaxLength(body.livestreamLink, 500, 'livestreamLink'),
    );
    if (body.positionScoringOverride !== undefined) {
      const overrideError = validatePositionScoringOverrideJson(overrideToString(body.positionScoringOverride));
      if (overrideError) throw HttpError.badRequest(overrideError);
    }

    const patch: UpdateTournamentInput = {};
    if (body.name !== undefined) patch.name = body.name;
    if (body.description !== undefined) patch.description = body.description;
    if (body.startDate !== undefined) patch.startDate = optionalDate(body.startDate, 'startDate');
    if (body.startTime !== undefined) patch.startTime = optionalDate(body.startTime, 'startTime');
    if (body.eventImageUrl !== undefined) patch.eventImageUrl = body.eventImageUrl;
    if (body.livestreamLink !== undefined) patch.livestreamLink = body.livestreamLink;
    if (body.announcements !== undefined) patch.announcements = body.announcements;
    if (body.playerNotifications !== undefined) patch.playerNotifications = body.playerNotifications !== false;
    if (body.allowMatchEditing !== undefined) patch.allowMatchEditing = body.allowMatchEditing !== false;
    if (body.positionScoringOverride !== undefined) patch.positionScoringOverride = parseOverride(body.positionScoringOverride);
    if (Object.keys(patch).length === 0) throw HttpError.badRequest('No valid fields to update');

    if (!(await updateTournamentDetails(db, id, patch))) throw HttpError.notFound('Tournament not found');
    return c.json(await getTournamentWithGame(db, id));
  })
  .delete('/:tournamentId', async (c) => {
    const id = idParam(c, 'tournamentId');
    const existing = await getTournamentEventImage(db, id);
    if (!existing) throw HttpError.notFound('Tournament not found');

    // One transaction: Discord message deletions are queued together with the delete (the bot reads the message rows
    // after the rows are gone). Everything below the tournament cascades.
    await db.transaction(async (tx) => {
      if (!(await lockTournament(tx, id))) throw new TournamentError('Tournament not found', 404);
      if (await hasActiveMatches(tx, id)) throw new TournamentError('Cannot delete tournament with active matches', 400);
      const matchIds = await listTournamentMatchesIds(tx, id);
      for (const matchId of matchIds) {
        await enqueueDeletion(tx, matchId);
        await removeFeedEvents(tx, matchId, MATCH_ACTION_EVENTS); // before the cascade clears the feed's match_id
      }
      await enqueueDeletion(tx, id);
      await deleteTournament(tx, id);
      // Uploaded files go with it: the tournament's matches' scorecard / stat images and the event image
      for (const matchId of matchIds) await deleteBlobsFor(tx, { type: 'match', id: matchId });
      if (existing.event_image_url) await deleteBlob(tx, existing.event_image_url);
    });

    logger.debug(`Tournament deleted: ${id}`);
    return c.json({ success: true });
  })

  // ── transition / bracket ──────────────────────────────────────────────────
  .post('/:tournamentId/transition', async (c) => {
    const id = idParam(c, 'tournamentId');
    const { newStatus } = await readJsonObject<{ newStatus: string }>(c);
    return c.json(await transitionTournament(db, id, newStatus ?? ''));
  })
  .post('/:tournamentId/bracket-assignments', async (c) => {
    const id = idParam(c, 'tournamentId');
    const { assignments } = await readJsonObject<{ assignments: BracketAssignment[] }>(c);
    if (!assignments || !Array.isArray(assignments)) throw HttpError.badRequest('Invalid assignments data');

    const tournament = await getTournament(db, id);
    if (!tournament || tournament.status !== 'assign') throw HttpError.notFound('Tournament not found or not in assignment phase');

    // The assignments themselves are applied by generate-matches; this validates the teams.
    for (const assignment of assignments) {
      const [team] = await db.select({ id: tournamentTeams.id }).from(tournamentTeams)
        .where(and(eq(tournamentTeams.id, String(assignment.teamId)), eq(tournamentTeams.tournament_id, id)));
      if (!team) throw HttpError.badRequest(`Team ${assignment.teamId} not found in tournament`);
    }
    return c.json({ message: 'Bracket assignments saved successfully', assignments });
  })
  .post('/:tournamentId/generate-matches', async (c) => {
    const id = idParam(c, 'tournamentId');
    const body = await readOptionalJsonObject<{ assignments: BracketAssignment[] }>(c);
    return c.json(await generateTournamentMatches(db, id, body.assignments));
  })
  .post('/:tournamentId/progress', async (c) => {
    return c.json(await progressTournament(db, idParam(c, 'tournamentId')));
  })
  .get('/:tournamentId/matches', async (c) => {
    const id = idParam(c, 'tournamentId');
    return conditionalGet(c, await getTournamentDetailFingerprint(db, id), async () => {
      const list = await listBracketMatches(db, id);
      return c.json({ matches: list, count: list.length });
    });
  })
  .get('/:tournamentId/standings', async (c) => {
    const id = idParam(c, 'tournamentId');
    return conditionalGet(c, await getTournamentDetailFingerprint(db, id), async () => {
      const tournament = await getTournament(db, id);
      if (!tournament) throw HttpError.notFound('Tournament not found');
      if (tournament.format === 'cumulative-points') return c.json({ standings: await getCumulativeStandings(db, id) });
      return c.json({ standings: await getBracketStandings(db, id) });
    });
  })
  .get('/:tournamentId/leaderboard', async (c) => {
    const id = idParam(c, 'tournamentId');
    const tournament = await getTournament(db, id);
    if (!tournament) throw HttpError.notFound('Tournament not found');
    if (tournament.format !== 'cumulative-points') throw HttpError.badRequest('Leaderboard is only available for cumulative-points tournaments');

    const leaderboard = (await getCumulativeStandings(db, id)).map((r) => ({
      rank: r.rank, participant_id: r.participant_id, player_key: r.player_key, username: r.username,
      total_points: r.total_points, matches_played: r.matches_played,
    }));
    return c.json({ tournament_id: id, tournament_name: tournament.name, leaderboard, match_breakdown: await getLeaderboardBreakdown(db, id) });
  })

  // ── teams / participants ──────────────────────────────────────────────────
  .get('/:tournamentId/participants', async (c) => {
    const id = idParam(c, 'tournamentId');
    const participants = (await listParticipants(db, id)).map((p) => ({
      id: p.id, user_id: p.user_id, discord_user_id: p.discord_user_id, username: p.username, joined_at: p.joined_at,
      team_assignment: p.team_assignment, signup_data: p.signup_data ?? null,
    }));
    // TODO(Stage 3): signup form configs were never stored in Postgres (no `signup_configs` table); the old route fell through to null as well.
    return c.json({ participants, signupConfig: null });
  })
  .get('/:tournamentId/teams', async (c) => {
    const id = idParam(c, 'tournamentId');
    if (!(await getTournament(db, id))) throw HttpError.notFound('Tournament not found');
    return c.json(await listTeamsWithMembers(db, id));
  })
  .post('/:tournamentId/teams', async (c) => {
    const id = idParam(c, 'tournamentId');
    const { teamName } = await readJsonObject<{ teamName: unknown }>(c);
    if (typeof teamName !== 'string' || teamName.trim().length === 0) throw HttpError.badRequest('Team name is required');
    if (teamName.length > 100) throw HttpError.badRequest('teamName must be 100 characters or fewer');
    const team = await createTeam(db, id, teamName.trim());
    return c.json({ ...team, members: [] }, 201);
  })
  .put('/:tournamentId/teams', async (c) => {
    const id = idParam(c, 'tournamentId');
    const { teams } = await readJsonObject<{ teams: unknown }>(c);
    if (!teams || !Array.isArray(teams)) throw HttpError.badRequest('Invalid team assignments data');
    await assignTeamMembers(db, id, teams as TeamAssignmentInput[]);
    return c.json({ success: true });
  })
  .put('/:tournamentId/teams/:teamId/logo', async (c) => {
    const tournamentId = idParam(c, 'tournamentId');
    const teamId = idParam(c, 'teamId');
    const { logo_url } = await readJsonObject<{ logo_url: unknown }>(c);
    if (!(await setTeamLogo(db, tournamentId, teamId, uploadPathOrNull(logo_url)))) throw HttpError.notFound('Team not found');
    return c.json({ success: true });
  })
  .delete('/:tournamentId/teams', async (c) => {
    const teamId = c.req.query('teamId');
    if (!teamId) throw HttpError.badRequest('Team ID is required');
    await deleteTeam(db, idParam(c, 'tournamentId'), teamId);
    return c.json({ success: true });
  });
