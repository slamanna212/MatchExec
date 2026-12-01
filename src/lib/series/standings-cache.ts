/**
 * Memo for `getSeriesStandingsResponse`: the series page re-polls standings every few seconds while a series runs, and
 * computing them loads ~10 tables. The cache entry is keyed by (series, scope, view) and is valid only while a one-query
 * fingerprint of every row the computation reads is unchanged.
 *
 * The fingerprint uses each row's `xmin` (the id of the transaction that wrote that row version, so it changes on every
 * INSERT and UPDATE, including tables without an `updated_at` such as placements or roster `left_at` changes) together
 * with the row count of each set (which catches DELETEs). Rows covered, mirroring `computeResponse` / `loadStandingsData`:
 *   series, its stages, events, entrants and members; the matches of its match events and of its tournament events, with
 *   their tournament_matches, teams, participants, games and placements; its tournaments, their teams and team members;
 *   and game_modes (scoring type).
 *
 * Entries also expire after `MAX_AGE_MS` and the cache holds at most `MAX_ENTRIES`, so a missed input can never be stale
 * for long. Per process; there is nothing to invalidate across pods because every read re-checks the fingerprint.
 */
import { and, eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../../../lib/db';
import { joinStamps, stamp } from '../utils/fingerprint';
import {
  gameModes, games, matchGamePlacements, matchGames, matchParticipants, matchTeams, matches, series, seriesEntrantMembers, seriesEntrants,
  seriesEventBatches, seriesEvents, seriesStages, tournamentMatches, tournamentTeamMembers, tournamentTeams, tournaments,
} from '../../../lib/db/schema';

/** Stamp of the series' generator batches (not part of the standings, but shown on the series page). */
export const seriesBatchesStamp = (seriesId: string): SQL => stamp(seriesEventBatches, eq(seriesEventBatches.series_id, seriesId));
/** Stamp of the games table (names / icons shown next to events). */
export const gamesStamp = (): SQL => stamp(games);

export const MAX_AGE_MS = 5 * 60_000;
export const MAX_ENTRIES = 100;

/**
 * Change marker for everything the standings of `seriesId` are computed from, or null when the series does not exist.
 * `extra` adds stamps for other rows a caller depends on (the series page ETag adds batches and games).
 */
export async function getStandingsFingerprint(ex: Executor, seriesId: string, extra: (SQL | ((seriesId: string) => SQL))[] = []): Promise<string | null> {
  // Builders are created fresh per use: drizzle's `.union()` mutates its left-hand builder, so a shared one would end up
  // containing itself.
  const eventMatchIds = () => ex.select({ id: seriesEvents.match_id }).from(seriesEvents)
    .where(and(eq(seriesEvents.series_id, seriesId), isNotNull(seriesEvents.match_id)));
  const eventTournamentIds = () => ex.select({ id: seriesEvents.tournament_id }).from(seriesEvents)
    .where(and(eq(seriesEvents.series_id, seriesId), isNotNull(seriesEvents.tournament_id)));
  // UNION rather than `id IN (...) OR tournament_id IN (...)`: the OR form defeats the indexes, and every stamp below that
  // filters on these ids then scans its whole table (all participants / games ever) instead of probing per match.
  const matchIds = () => ex.select({ id: matches.id }).from(matches).where(inArray(matches.id, eventMatchIds()))
    .union(ex.select({ id: matches.id }).from(matches).where(inArray(matches.tournament_id, eventTournamentIds())));
  const matchTournamentIds = () => ex.select({ id: matches.tournament_id }).from(matches)
    .where(and(inArray(matches.id, matchIds()), isNotNull(matches.tournament_id)));
  const teamWhere = () => inArray(tournamentTeams.tournament_id, eventTournamentIds().union(matchTournamentIds()));
  const teamIds = () => ex.select({ id: tournamentTeams.id }).from(tournamentTeams).where(teamWhere());
  const gameIds = () => ex.select({ id: matchGames.id }).from(matchGames).where(inArray(matchGames.match_id, matchIds()));

  const parts: SQL[] = [
    stamp(seriesStages, eq(seriesStages.series_id, seriesId)),
    stamp(seriesEvents, eq(seriesEvents.series_id, seriesId)),
    stamp(seriesEntrants, eq(seriesEntrants.series_id, seriesId)),
    stamp(seriesEntrantMembers, eq(seriesEntrantMembers.series_id, seriesId)),
    stamp(matches, inArray(matches.id, matchIds())),
    stamp(tournamentMatches, inArray(tournamentMatches.match_id, matchIds())),
    stamp(matchTeams, inArray(matchTeams.match_id, matchIds())),
    stamp(matchParticipants, inArray(matchParticipants.match_id, matchIds())),
    stamp(matchGames, inArray(matchGames.match_id, matchIds())),
    stamp(matchGamePlacements, inArray(matchGamePlacements.match_game_id, gameIds())),
    stamp(tournaments, inArray(tournaments.id, eventTournamentIds())),
    stamp(tournamentTeams, teamWhere()),
    stamp(tournamentTeamMembers, inArray(tournamentTeamMembers.team_id, teamIds())),
    stamp(gameModes),
    ...extra.map((e) => (typeof e === 'function' ? e(seriesId) : e)),
  ];
  const [row] = await ex
    .select({ fp: sql<string>`${series}.xmin::text || '|' || ${joinStamps(parts)}` })
    .from(series)
    .where(eq(series.id, seriesId));
  return row?.fp ?? null;
}

interface Entry<T> { fingerprint: string; value: T; at: number }
const cache = new Map<string, Entry<unknown>>();

/**
 * Return the cached value for `key` when the series' fingerprint is unchanged, otherwise run `compute` and cache it.
 * `compute` returning null (unknown series) is never cached.
 */
export async function withStandingsCache<T>(
  ex: Executor,
  seriesId: string,
  key: string,
  compute: () => Promise<T | null>,
  now = Date.now(),
): Promise<T | null> {
  const fingerprint = await getStandingsFingerprint(ex, seriesId);
  if (fingerprint === null) return compute();
  const cacheKey = `${seriesId}|${key}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.fingerprint === fingerprint && now - hit.at < MAX_AGE_MS) {
    // refresh LRU position
    cache.delete(cacheKey);
    cache.set(cacheKey, hit);
    return hit.value as T;
  }
  const value = await compute();
  if (value !== null) {
    cache.delete(cacheKey);
    cache.set(cacheKey, { fingerprint, value, at: now });
    while (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
  }
  return value;
}

/** Tests: empty the cache. */
export function clearStandingsCache(): void {
  cache.clear();
}

export function standingsCacheSize(): number {
  return cache.size;
}
