/**
 * ETag fingerprint for the polled tournament page endpoints (`GET /api/tournaments/:id`, `/matches`, `/standings`): one
 * statement stamping every row they read, so an unchanged poll is answered with 304 before the bracket / standings work.
 */
import { eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../../../lib/db';
import {
  gameModes, games, matchGamePlacements, matchGames, matchParticipants, matchTeams, matches, seriesEntrants, tournamentMatches,
  tournamentParticipants, tournamentRoundByes, tournamentTeamMembers, tournamentTeams, tournaments,
} from '../../../lib/db/schema';
import { joinStamps, stamp } from '../utils/fingerprint';

/** Change marker for a tournament and everything its page shows, or null when the tournament does not exist. */
export async function getTournamentDetailFingerprint(ex: Executor, tournamentId: string): Promise<string | null> {
  const matchIds = ex.select({ id: matches.id }).from(matches).where(eq(matches.tournament_id, tournamentId));
  const gameIds = ex.select({ id: matchGames.id }).from(matchGames).where(inArray(matchGames.match_id, matchIds));
  const teamIds = ex.select({ id: tournamentTeams.id }).from(tournamentTeams).where(eq(tournamentTeams.tournament_id, tournamentId));
  const entrantIds = ex.select({ id: tournamentTeams.series_entrant_id }).from(tournamentTeams).where(eq(tournamentTeams.tournament_id, tournamentId));
  const memberDiscordIds = ex.select({ id: tournamentTeamMembers.discord_user_id }).from(tournamentTeamMembers).where(inArray(tournamentTeamMembers.team_id, teamIds));
  const parts = [
    stamp(tournamentTeams, eq(tournamentTeams.tournament_id, tournamentId)),
    stamp(tournamentTeamMembers, inArray(tournamentTeamMembers.team_id, teamIds)),
    stamp(tournamentParticipants, eq(tournamentParticipants.tournament_id, tournamentId)),
    stamp(tournamentRoundByes, eq(tournamentRoundByes.tournament_id, tournamentId)),
    stamp(tournamentMatches, eq(tournamentMatches.tournament_id, tournamentId)),
    stamp(matches, eq(matches.tournament_id, tournamentId)),
    stamp(matchTeams, inArray(matchTeams.match_id, matchIds)),
    stamp(matchParticipants, inArray(matchParticipants.match_id, matchIds)),
    stamp(matchGames, inArray(matchGames.match_id, matchIds)),
    stamp(matchGamePlacements, inArray(matchGamePlacements.match_game_id, gameIds)),
    stamp(seriesEntrants, inArray(seriesEntrants.id, entrantIds)),
    // Member avatars are looked up from any match the player signed up for (the scheduler refreshes them).
    stamp(matchParticipants, inArray(matchParticipants.discord_user_id, memberDiscordIds)),
    stamp(games, eq(games.id, tournaments.game_id)),
    stamp(gameModes, eq(gameModes.game_id, tournaments.game_id)),
  ];
  const [row] = await ex
    .select({ fp: sql<string>`${tournaments}.xmin::text || '|' || ${joinStamps(parts)}` })
    .from(tournaments)
    .where(eq(tournaments.id, tournamentId));
  return row?.fp ?? null;
}
