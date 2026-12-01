/**
 * Custom hook for fetching match games data
 */

import { useState, useEffect } from 'react';
import { logger } from '@/lib/logger/client';
import { apiGet } from '@/lib/api';

export interface MatchGame {
  id: string;
  match_id: string;
  round: number;
  map_id: string;
  map_name: string;
  image_url?: string;
  mode_id: string;
  mode_scoring_type?: 'Normal' | 'FFA' | 'Position';
  game_id: string;
  status: 'pending' | 'ongoing' | 'completed';
  winner_id?: string;
  participant_winner_id?: string;
  is_ffa_mode?: boolean;
}

export interface MatchParticipant {
  id: string;
  username: string;
  team_assignment?: string;
}

export interface MatchTeam {
  id: string;
  team_name: string;
  team_color?: string;
  team_order: number;
}

export interface UseMatchGamesDataResult {
  matchGames: MatchGame[];
  participants: MatchParticipant[];
  /** N-team aware: all non-reserve match_teams, ordered by team_order. */
  teams: MatchTeam[];
  team1Name: string | null;
  team2Name: string | null;
  loading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}

export function useMatchGamesData(matchId: string): UseMatchGamesDataResult {
  const [matchGames, setMatchGames] = useState<MatchGame[]>([]);
  const [participants, setParticipants] = useState<MatchParticipant[]>([]);
  const [teams, setTeams] = useState<MatchTeam[]>([]);
  const [team1Name, setTeam1Name] = useState<string | null>(null);
  const [team2Name, setTeam2Name] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchGamesData = async (): Promise<MatchGame[]> => {
    // Cache-busting query: the games list changes as maps are scored.
    const data = await apiGet<{ games?: MatchGame[] }>(`/api/matches/${matchId}/games?t=${Date.now()}`, 'Failed to load match games');
    return data.games || [];
  };

  const fetchParticipantsData = async (): Promise<MatchParticipant[]> => {
    const data = await apiGet<{ participants?: MatchParticipant[] }>(`/api/matches/${matchId}/participants`).catch(() => null);
    return data?.participants || [];
  };

  const fetchTeamNames = async (): Promise<{ team1: string | null; team2: string | null }> => {
    const matchData = await apiGet<{ team1_name?: string | null; team2_name?: string | null }>(`/api/matches/${matchId}`).catch(() => null);
    return { team1: matchData?.team1_name || null, team2: matchData?.team2_name || null };
  };

  const fetchTeams = async (): Promise<MatchTeam[]> => {
    const data = await apiGet<{ teams?: Array<MatchTeam & { is_reserve?: boolean }> }>(`/api/matches/${matchId}/teams`).catch(() => null);
    return (data?.teams || []).filter((t) => !t.is_reserve);
  };

  const fetchMatchData = async () => {
    if (!matchId || matchId.trim() === '') {
      logger.debug('useMatchGamesData: Waiting for valid matchId');
      setLoading(true);
      setError(null);
      return;
    }

    try {
      setLoading(true);
      setError(null);

      const games = await fetchGamesData();
      setMatchGames(games);

      const participants = await fetchParticipantsData();
      setParticipants(participants);

      const [{ team1, team2 }, teams] = await Promise.all([fetchTeamNames(), fetchTeams()]);
      setTeam1Name(team1);
      setTeam2Name(team2);
      setTeams(teams);
    } catch (err) {
      logger.error('useMatchGamesData: Error fetching match data:', err);
      setError(err instanceof Error ? err.message : 'Failed to load match data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMatchData();
  }, [matchId]);

  return {
    matchGames,
    participants,
    teams,
    team1Name,
    team2Name,
    loading,
    error,
    refetch: fetchMatchData
  };
}
