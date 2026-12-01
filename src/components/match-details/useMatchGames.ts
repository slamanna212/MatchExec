import { useState, useEffect, useCallback } from 'react';
import { logger } from '@/lib/logger/client';
import { createConditionalFetch } from '@/lib/conditional-fetch';

interface MatchGameResult {
  id: string;
  match_id: string;
  round: number;
  map_id: string;
  map_name: string;
  winner_id?: string;
  status: 'pending' | 'ongoing' | 'completed';
}

interface Match {
  id: string;
  status: string;
}

export function useMatchGames(match: Match | null, opened: boolean) {
  const [matchGames, setMatchGames] = useState<MatchGameResult[]>([]);
  const [gamesLoading, setGamesLoading] = useState(false);
  // matchGames only ever changes from a 200 of this URL, so every call can revalidate (304 = keep what we have).
  const [cfetch] = useState(createConditionalFetch);

  const fetchMatchGames = useCallback(async () => {
    if (!match || !opened) return;
    if (match.status !== 'battle' && match.status !== 'complete') return;

    const url = `/api/matches/${match.id}/games`;
    try {
      setGamesLoading(true);
      const response = await cfetch(url);
      if (response?.ok) {
        const data = await response.json();
        setMatchGames(data.games || []);
      }
    } catch (error) {
      logger.error('Failed to fetch match games:', error);
      cfetch.forget(url);
    } finally {
      setGamesLoading(false);
    }
  }, [match, opened, cfetch]);

  useEffect(() => {
    fetchMatchGames();
  }, [fetchMatchGames]);

  return { matchGames, gamesLoading, refetch: fetchMatchGames };
}
