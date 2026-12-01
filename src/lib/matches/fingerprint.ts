/**
 * ETag fingerprint for the polled match detail endpoints (`GET /api/matches/:id`, `/participants`, `/games`): one statement
 * stamping every row they read, so an unchanged poll is answered with 304 before any of the detail queries run.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../../../lib/db';
import {
  gameMaps, gameModes, games, matchGamePlacements, matchGames, matchParticipants, matchTeams, matches, seriesEntrants, tournaments,
} from '../../../lib/db/schema';
import { joinStamps, stamp } from '../utils/fingerprint';

/** Change marker for a match and everything its detail endpoints show, or null when the match does not exist. */
export async function getMatchDetailFingerprint(ex: Executor, matchId: string): Promise<string | null> {
  const gameIds = ex.select({ id: matchGames.id }).from(matchGames).where(eq(matchGames.match_id, matchId));
  const entrantIds = ex.select({ id: matchTeams.series_entrant_id }).from(matchTeams).where(eq(matchTeams.match_id, matchId));
  const parts = [
    stamp(matchParticipants, eq(matchParticipants.match_id, matchId)),
    stamp(matchTeams, eq(matchTeams.match_id, matchId)),
    stamp(matchGames, eq(matchGames.match_id, matchId)),
    stamp(matchGamePlacements, inArray(matchGamePlacements.match_game_id, gameIds)),
    stamp(seriesEntrants, inArray(seriesEntrants.id, entrantIds)),
    stamp(games, eq(games.id, matches.game_id)),
    stamp(gameModes, and(eq(gameModes.game_id, matches.game_id), eq(gameModes.id, matches.mode_id))),
    stamp(gameMaps, eq(gameMaps.game_id, matches.game_id)),
    stamp(tournaments, eq(tournaments.id, matches.tournament_id)),
  ];
  const [row] = await ex
    .select({ fp: sql<string>`${matches}.xmin::text || '|' || ${joinStamps(parts)}` })
    .from(matches)
    .where(eq(matches.id, matchId));
  return row?.fp ?? null;
}
