import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { logger } from '@/lib/logger/client';
import { ApiError, apiGet } from '@/lib/api';
import type { MatchWithGameDetails, ReminderData, SignupConfig } from '@/shared/types';

export interface MatchParticipant {
  id: string;
  user_id: string;
  username: string;
  joined_at: string;
  signup_data: Record<string, unknown>;
}

/**
 * First load for the match pages (live and history): the match, its participants (+ signup form config) and reminders.
 * `error` is set when the match itself cannot be loaded; participants / reminders fall back to empty.
 */
export function useMatchPageData(matchId: string): {
  match: MatchWithGameDetails | null;
  setMatch: Dispatch<SetStateAction<MatchWithGameDetails | null>>;
  participants: MatchParticipant[];
  setParticipants: Dispatch<SetStateAction<MatchParticipant[]>>;
  signupConfig: SignupConfig | null;
  setSignupConfig: Dispatch<SetStateAction<SignupConfig | null>>;
  reminders: ReminderData[];
  setReminders: Dispatch<SetStateAction<ReminderData[]>>;
  loading: boolean;
  error: string | null;
} {
  const [match, setMatch] = useState<MatchWithGameDetails | null>(null);
  const [participants, setParticipants] = useState<MatchParticipant[]>([]);
  const [signupConfig, setSignupConfig] = useState<SignupConfig | null>(null);
  const [reminders, setReminders] = useState<ReminderData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const [matchData, participantsData, remindersData] = await Promise.all([
          apiGet<MatchWithGameDetails>(`/api/matches/${matchId}`, 'Failed to load match'),
          apiGet<{ participants?: MatchParticipant[]; signupConfig?: SignupConfig | null }>(`/api/matches/${matchId}/participants`).catch(() => ({ participants: [], signupConfig: null })),
          apiGet<{ reminders?: ReminderData[] }>(`/api/matches/${matchId}/reminders`).catch(() => ({ reminders: [] })),
        ]);
        if (cancelled) return;
        setMatch(matchData);
        setParticipants(participantsData.participants || []);
        setSignupConfig(participantsData.signupConfig || null);
        setReminders(remindersData.reminders || []);
      } catch (err) {
        logger.error('Error fetching match data:', err);
        if (!cancelled) setError(err instanceof ApiError && err.status === 404 ? 'Match not found' : 'Failed to load match');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [matchId]);

  return { match, setMatch, participants, setParticipants, signupConfig, setSignupConfig, reminders, setReminders, loading, error };
}
