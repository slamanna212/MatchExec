/** `POST /api/matches/:matchId/assign-teams`: validate the whole body, then write all assignments atomically. */
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../../lib/db';
import { matchParticipants, matchTeams } from '../../../lib/db/schema';
import { enqueueBotRequest } from '../discord-queues';
import { getDiscordSettings } from '../settings';
import { caseOf, lastWins } from '../utils/bulk';
import { createMatchTeams, lockMatch, TeamAssignmentError } from './teams';
import { DomainError } from '../../../shared/errors';

type TeamRow = typeof matchTeams.$inferSelect;

/** `resolveMatchTeam` against an already loaded team list ('blue' | 'red' | 'reserve' | match_teams.id). */
function resolveLoadedTeam(teams: TeamRow[], teamRef: string): TeamRow | undefined {
  if (teamRef === 'blue') return teams.find((t) => t.team_order === 0 && !t.is_reserve);
  if (teamRef === 'red') return teams.find((t) => t.team_order === 1 && !t.is_reserve);
  if (teamRef === 'reserve') return teams.find((t) => t.is_reserve);
  return teams.find((t) => t.id === teamRef);
}

export interface AssignmentEntry {
  participantId: string;
  /** match_teams.id */
  teamId?: string;
  /** Legacy: 'blue' | 'red' | 'reserve' */
  team?: string;
  receives_map_codes?: boolean;
}

export interface TeamVoiceChannelEntry { teamId: string; channelId: string }

export interface AssignTeamsInput {
  teamAssignments: AssignmentEntry[];
  /** Only touched when present, so a plain "save assignments" never wipes existing voice channels. */
  teamVoiceChannels?: TeamVoiceChannelEntry[];
  /** Legacy blue/red voice fields: map onto the team_order 0 / 1 teams. `undefined` = not sent. */
  blueTeamVoiceChannel?: string | null;
  redTeamVoiceChannel?: string | null;
}

export class AssignTeamsError extends DomainError {
  constructor(message: string, status: 400 | 404 | 409) {
    super(message, status);
  }
}

const ASSIGNABLE_STATUSES = ['gather', 'assign'];

/**
 * Race: the status check, validation and writes all happen under the match row lock, so a concurrent transition to
 * battle (or a second save) can't interleave. Commander DM requests are enqueued in the same transaction, only for
 * commanders whose commander status or team actually changed.
 */
export async function assignTeams(matchId: string, input: AssignTeamsInput): Promise<void> {
  try {
    await db.transaction(async (tx) => {
      const match = await lockMatch(tx, matchId);
      if (!match) throw new AssignTeamsError('Match not found', 404);
      if (!ASSIGNABLE_STATUSES.includes(match.status)) {
        throw new AssignTeamsError(`Teams can only be assigned while the match is in gather or assign (current: ${match.status})`, 409);
      }
      await createMatchTeams(tx, matchId); // safety net: make sure team rows exist (idempotent)

      // Validate the entire body before writing anything. The match's participants and teams are read once (the body can
      // carry every player of the match) instead of a few queries per entry.
      const participants = new Map((await tx
        .select({ id: matchParticipants.id, team_id: matchParticipants.team_id, receives_map_codes: matchParticipants.receives_map_codes, discord_user_id: matchParticipants.discord_user_id })
        .from(matchParticipants).where(eq(matchParticipants.match_id, matchId))).map((p) => [p.id, p]));
      const teams = await tx.select().from(matchTeams).where(eq(matchTeams.match_id, matchId)).orderBy(matchTeams.is_reserve, matchTeams.team_order);

      const resolved: Array<{ entry: AssignmentEntry; teamId: string }> = [];
      for (const assignment of input.teamAssignments) {
        if (!assignment || typeof assignment.participantId !== 'string' || !assignment.participantId) {
          throw new AssignTeamsError('Each assignment requires a participantId', 400);
        }
        const teamRef = assignment.teamId ?? assignment.team;
        if (!teamRef || typeof teamRef !== 'string') throw new AssignTeamsError(`Assignment missing teamId or team for participant ${assignment.participantId}`, 400);
        if (!assignment.teamId && assignment.team && !['reserve', 'blue', 'red'].includes(assignment.team)) {
          throw new AssignTeamsError(`Invalid legacy team assignment: ${assignment.team}`, 400);
        }
        if (!participants.has(assignment.participantId)) throw new AssignTeamsError(`Participant ${assignment.participantId} does not belong to this match`, 400);
        const team = resolveLoadedTeam(teams, teamRef);
        if (!team) throw new AssignTeamsError(`Team '${teamRef}' does not belong to match ${matchId}`, 400);
        resolved.push({ entry: assignment, teamId: team.id });
      }
      for (const v of input.teamVoiceChannels ?? []) {
        if (!v || typeof v.teamId !== 'string') throw new AssignTeamsError('Invalid teamVoiceChannels entry', 400);
        if (!teams.some((t) => t.id === v.teamId)) throw new AssignTeamsError(`Team ${v.teamId} does not belong to this match`, 400);
      }

      // Writes: one bulk UPDATE per column. A participant listed twice ends on its last entry, as sequential updates would.
      const teamPairs = lastWins(resolved.map(({ entry, teamId }) => [entry.participantId, teamId] as const));
      if (teamPairs.length > 0) {
        await tx.update(matchParticipants).set({ team_id: caseOf(matchParticipants.id, teamPairs, 'text') })
          .where(and(eq(matchParticipants.match_id, matchId), inArray(matchParticipants.id, teamPairs.map(([id]) => id))));
      }
      const mapCodePairs = lastWins(resolved.filter(({ entry }) => entry.receives_map_codes !== undefined)
        .map(({ entry }) => [entry.participantId, !!entry.receives_map_codes] as const));
      if (mapCodePairs.length > 0) {
        await tx.update(matchParticipants).set({ receives_map_codes: caseOf(matchParticipants.id, mapCodePairs, 'boolean') })
          .where(and(eq(matchParticipants.match_id, matchId), inArray(matchParticipants.id, mapCodePairs.map(([id]) => id))));
      }
      if (input.teamVoiceChannels) {
        const voicePairs = lastWins(input.teamVoiceChannels.map((v) => [v.teamId, v.channelId || null] as const));
        if (voicePairs.length > 0) {
          await tx.update(matchTeams).set({ voice_channel_id: caseOf(matchTeams.id, voicePairs, 'text') })
            .where(and(eq(matchTeams.match_id, matchId), inArray(matchTeams.id, voicePairs.map(([id]) => id))));
        }
      } else {
        for (const [order, value] of [[0, input.blueTeamVoiceChannel], [1, input.redTeamVoiceChannel]] as const) {
          if (value === undefined) continue;
          await tx.update(matchTeams).set({ voice_channel_id: value || null })
            .where(and(eq(matchTeams.match_id, matchId), eq(matchTeams.team_order, order), eq(matchTeams.is_reserve, false)));
        }
      }

      // Commander DMs only for real changes (compared with the state read above, before the writes).
      const discord = await getDiscordSettings(tx);
      if (!discord?.commander_dm_enabled) return;
      const teamName = new Map(teams.map((t) => [t.id, t.team_name]));
      const finalTeam = new Map(teamPairs);
      const finalMapCodes = new Map(mapCodePairs);
      const notified = new Set<string>();
      for (const { entry } of resolved) {
        const id = entry.participantId;
        if (notified.has(id)) continue;
        notified.add(id);
        if (!finalMapCodes.get(id)) continue;
        const teamId = finalTeam.get(id)!;
        const prev = participants.get(id)!;
        if (prev.receives_map_codes && prev.team_id === teamId) continue;
        if (prev.discord_user_id) {
          await enqueueBotRequest(tx, 'commander_dm', { matchId, discordUserId: prev.discord_user_id, team: teamName.get(teamId) ?? '' });
        }
      }
    });
  } catch (error) {
    if (error instanceof TeamAssignmentError) throw new AssignTeamsError(error.message, 400);
    throw error;
  }
}
