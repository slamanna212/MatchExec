import { logger } from '@/lib/logger/client';
import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import {
  Skeleton,
  Container,
  Text,
  Center,
  Stack,
  Grid,
  Card,
  Group,
  Breadcrumbs,
  Anchor
} from '@mantine/core';
import { modals } from '@mantine/modals';
import type { TournamentWithGameDetails } from '@/shared/types';
import { TournamentInfoPanel } from '@/components/tournament-details/TournamentInfoPanel';
import { TournamentContentPanel } from '@/components/tournament-details/TournamentContentPanel';
import type { CumulativeStanding } from '@/components/tournament/leaderboard-view';
import { showError, notificationHelper } from '@/lib/notifications';
import { usePolling } from '@/hooks/usePolling';
import { useRefreshInterval } from '@/lib/ui-settings-client';
import { createConditionalFetch } from '@/lib/conditional-fetch';
import { ApiError, apiConditional, apiDelete, apiGet, apiPost, errorMessage } from '@/lib/api';
import { generateTournamentBracket, progressTournament, runStatusTransition } from '@/lib/status-transition';
import type { BracketAssignment, BracketMatch, TeamStanding, TournamentTeamWithMembers as TeamWithMembers } from '@/shared/types';

type TournamentWithGame = TournamentWithGameDetails & { teams?: TeamWithMembers[] };





export default function TournamentPage() {
  const { tournamentId } = useParams() as { tournamentId: string };
  const navigate = useNavigate();
  const [tournament, setTournament] = useState<TournamentWithGame | null>(null);
  const [teams, setTeams] = useState<TeamWithMembers[]>([]);
  const [matches, setMatches] = useState<BracketMatch[]>([]);
  const [standings, setStandings] = useState<(TeamStanding | CumulativeStanding)[]>([]);
  const [loading, setLoading] = useState(true);
  const [contentLoading, setContentLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refreshInterval = useRefreshInterval();
  // Silent polls revalidate with If-None-Match: an unchanged tournament costs the server one fingerprint query (304).
  const [cfetch] = useState(createConditionalFetch);

  const hasBracket = matches.length > 0;

  // Fetch matches
  const fetchMatches = useCallback(async (silent = false) => {
    if (!silent) setContentLoading(true);
    const url = `/api/tournaments/${tournamentId}/matches`;
    try {
      const data = await apiConditional<{ matches?: BracketMatch[] }>(cfetch, url, silent);
      if (data) setMatches(data.matches || []);
    } catch (err) {
      logger.error('Error fetching tournament matches:', err);
      cfetch.forget(url);
    } finally {
      if (!silent) setContentLoading(false);
    }
  }, [tournamentId, cfetch]);

  // Fetch standings
  const fetchStandings = useCallback(async (silent = false) => {
    const url = `/api/tournaments/${tournamentId}/standings`;
    try {
      const data = await apiConditional<{ standings?: Array<TeamStanding | CumulativeStanding> }>(cfetch, url, silent);
      if (data) setStandings(data.standings || []);
    } catch (err) {
      logger.error('Error fetching tournament standings:', err);
      cfetch.forget(url);
    }
  }, [tournamentId, cfetch]);

  // Fetch tournament data (includes teams)
  const fetchTournament = useCallback(async (silent = false) => {
    const url = `/api/tournaments/${tournamentId}`;
    try {
      const data = await apiConditional<TournamentWithGame>(cfetch, url, silent);
      if (data) {
        setTournament(data);
        setTeams(data.teams || []);
      }
    } catch (err) {
      logger.error('Error fetching tournament:', err);
      cfetch.forget(url);
    }
  }, [tournamentId, cfetch]);

  // Initial data fetch
  useEffect(() => {
    const fetchData = async () => {
      try {
        setLoading(true);
        const [tournamentData, matchesData, standingsData] = await Promise.all([
          apiGet<TournamentWithGame>(`/api/tournaments/${tournamentId}`, 'Failed to load tournament'),
          apiGet<{ matches?: BracketMatch[] }>(`/api/tournaments/${tournamentId}/matches`).catch(() => null),
          apiGet<{ standings?: Array<TeamStanding | CumulativeStanding> }>(`/api/tournaments/${tournamentId}/standings`).catch(() => null),
        ]);
        setTournament(tournamentData);
        setTeams(tournamentData.teams || []);
        if (matchesData) setMatches(matchesData.matches || []);
        if (standingsData) setStandings(standingsData.standings || []);
      } catch (err) {
        logger.error('Error fetching tournament data:', err);
        setError(err instanceof ApiError && err.status === 404 ? 'Tournament not found' : 'Failed to load tournament');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [tournamentId]);

  // Auto-refresh during active phases (paused while the tab is hidden)
  const pollActive = !!tournament && tournament.status !== 'complete' && tournament.status !== 'created';
  usePolling(() => {
    fetchTournament(true);
    fetchMatches(true);
    if (tournament?.status === 'battle') {
      fetchStandings(true);
    }
  }, pollActive ? refreshInterval * 1000 : null);

  // Handle status transition
  const handleStatusTransition = useCallback(async (newStatus: string) => {
    if (!tournament) return;
    const updated = await runStatusTransition<Partial<TournamentWithGame>>('tournament', tournament.id, newStatus);
    if (updated) setTournament(prev => prev ? { ...prev, ...updated } : (updated as TournamentWithGame));
  }, [tournament]);

  // Handle delete
  const handleDelete = useCallback(() => {
    if (!tournament) return;

    modals.openConfirmModal({
      title: 'Delete Tournament',
      children: (
        <Stack gap="sm">
          <Text size="sm">
            Are you sure you want to delete &quot;{tournament.name}&quot;?
          </Text>
          {tournament.status === 'battle' && (
            <Text size="sm" c="orange" fw={500}>
              ⚠️ This tournament has active matches that will also be deleted.
            </Text>
          )}
          {(tournament.participant_count || 0) > 0 && (
            <Text size="sm" c="orange" fw={500}>
              ⚠️ This tournament has {tournament.participant_count} registered participants.
            </Text>
          )}
          <Text size="sm" c="red" fw={500}>This action cannot be undone.</Text>
        </Stack>
      ),
      labels: { confirm: 'Delete Tournament', cancel: 'Cancel' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await apiDelete(`/api/tournaments/${tournament.id}`, undefined, 'Failed to delete tournament. Please try again.');
          navigate('/tournaments');
        } catch (err) {
          logger.error('Error deleting tournament:', err);
          showError(errorMessage(err, 'An error occurred while deleting the tournament.'));
        }
      },
    });
  }, [tournament, navigate]);

  // Handle generate bracket
  const handleGenerateBracket = useCallback(async () => {
    if (!tournament) return;
    if (await generateTournamentBracket(tournament.id)) await fetchMatches();
  }, [tournament, fetchMatches]);

  // Handle progress tournament
  const handleProgressTournament = useCallback(async () => {
    if (!tournament) return;
    if (await progressTournament(tournament.id)) await Promise.all([fetchTournament(), fetchMatches()]);
  }, [tournament, fetchTournament, fetchMatches]);

  // Handle bracket assignment
  const handleBracketAssignment = useCallback(async (assignments: BracketAssignment[]) => {
    if (!tournament) return;

    try {
      await apiPost(`/api/tournaments/${tournament.id}/bracket-assignments`, { assignments }, 'Failed to save bracket assignments');
    } catch (err) {
      logger.error('Error saving bracket assignments:', err);
      showError(errorMessage(err, 'Failed to save bracket assignments'));
    }
  }, [tournament]);

  // Handle starting a single match
  const handleStartMatch = useCallback(async (matchId: string) => {
    // If tournament hasn't been started yet, start it (which auto-starts all round-1 matches)
    if (tournament?.status === 'assign') {
      await handleStatusTransition('battle');
      await fetchMatches(true);
      return;
    }

    if (await runStatusTransition('match', matchId, 'battle')) await fetchMatches(true);
  }, [fetchMatches, tournament, handleStatusTransition]);

  // Handle starting all gather-phase matches at once
  const handleStartAllMatches = useCallback(async (matchIds: string[]) => {
    // If tournament hasn't been started yet, start it (which auto-starts all round-1 matches)
    if (tournament?.status === 'assign') {
      await handleStatusTransition('battle');
      await fetchMatches(true);
      return;
    }

    const notificationId = `start-all-matches-${tournamentId}`;
    notificationHelper.loading({ id: notificationId, message: `Starting ${matchIds.length} matches...` });
    const results = await Promise.allSettled(matchIds.map(id => apiPost(`/api/matches/${id}/transition`, { newStatus: 'battle' })));
    const failed = results.filter((r) => r.status === 'rejected');
    if (failed.length === 0) {
      notificationHelper.update(notificationId, { type: 'success', message: 'All matches started!' });
    } else {
      logger.error('Error starting matches:', failed.map((r) => (r as PromiseRejectedResult).reason));
      notificationHelper.update(notificationId, {
        type: 'error',
        message: `${failed.length} of ${matchIds.length} matches could not be started`,
      });
    }
    await fetchMatches(true);
  }, [tournamentId, fetchMatches, tournament, handleStatusTransition]);

  if (loading) {
    return (
      <div className="container mx-auto py-6 px-2">
        <Stack gap="lg">
          <Group gap="xs">
            <Skeleton height={16} width={80} />
            <Skeleton height={16} width={8} />
            <Skeleton height={16} width={140} />
          </Group>
          <Grid>
            <Grid.Col span={{ base: 12, md: 4 }}>
              <Stack gap="md">
                <Card withBorder padding="lg" shadow="sm">
                  <Stack gap="md">
                    <Group>
                      <Skeleton circle height={50} />
                      <Stack gap="xs" style={{ flex: 1 }}>
                        <Skeleton height={20} width="65%" />
                        <Skeleton height={16} width="45%" />
                      </Stack>
                      <Skeleton circle height={60} />
                    </Group>
                    <Stack gap="xs">
                      <Skeleton height={14} width="30%" />
                      <Skeleton height={14} width="90%" />
                      <Skeleton height={14} width="70%" />
                    </Stack>
                    <Skeleton height={200} radius="md" />
                  </Stack>
                </Card>
                <Card withBorder padding="lg" shadow="sm">
                  <Stack gap="sm">
                    <Group justify="space-between">
                      <Skeleton height={14} width="30%" />
                      <Skeleton height={20} width="35%" radius="xl" />
                    </Group>
                    {[35, 30, 25].map((w, i) => (
                      <Group key={i} justify="space-between">
                        <Skeleton height={14} width={`${w}%`} />
                        <Skeleton height={14} width="30%" />
                      </Group>
                    ))}
                  </Stack>
                </Card>
                <Card withBorder padding="lg" shadow="sm">
                  <div className="grid grid-cols-2 gap-2">
                    <Skeleton height={36} radius="sm" />
                    <Skeleton height={36} radius="sm" />
                    <Skeleton height={36} radius="sm" />
                    <Skeleton height={36} radius="sm" />
                  </div>
                </Card>
              </Stack>
            </Grid.Col>
            <Grid.Col span={{ base: 12, md: 8 }}>
              <Stack gap="md">
                <Group justify="center">
                  <Skeleton height={36} width={320} radius="xl" />
                </Group>
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} height={120} radius="sm" />
                ))}
              </Stack>
            </Grid.Col>
          </Grid>
        </Stack>
      </div>
    );
  }

  if (error || !tournament) {
    return (
      <Container>
        <Center style={{ minHeight: '400px' }}>
          <Stack align="center" gap="md">
            <Text size="xl" fw={600} c="red">
              {error || 'Tournament not found'}
            </Text>
            <Text size="sm" c="dimmed">
              The tournament you&apos;re looking for doesn&apos;t exist or has been deleted.
            </Text>
          </Stack>
        </Center>
      </Container>
    );
  }

  const isHistory = tournament.status === 'complete';
  const parentTitle = isHistory ? 'Tournament History' : 'Tournaments';
  const parentHref = isHistory ? '/tournaments/history' : '/tournaments';

  return (
    <div className="container mx-auto py-6 pl-2 pr-2">
      <Breadcrumbs mb="xs" visibleFrom="sm" style={{ marginLeft: '0.5rem' }}>
        <Anchor size="sm" c="dimmed" component={Link} to={parentHref}>{parentTitle}</Anchor>
        <Text size="sm">{tournament.name}</Text>
      </Breadcrumbs>
      <Anchor
        component={Link}
        to={parentHref}
        size="sm"
        c="dimmed"
        hiddenFrom="sm"
        style={{ display: 'block', marginBottom: '0.5rem', marginLeft: '0.5rem' }}
      >
        ← {parentTitle}
      </Anchor>

      <Grid gap="lg">
        <Grid.Col span={{ base: 12, md: 4 }} pl={{ base: 'md', md: 0 }}>
          <TournamentInfoPanel
            tournament={tournament}
            hasBracket={hasBracket}
            onAssignTeams={() => navigate(`/tournaments/${tournamentId}/assign`)}
            onDelete={handleDelete}
            onEdit={() => navigate(`/tournaments/${tournamentId}/edit`)}
            onStatusTransition={handleStatusTransition}
            onGenerateBracket={handleGenerateBracket}
            onProgressTournament={handleProgressTournament}
          />
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 8 }} pr={{ base: 'md', md: 0 }}>
          <TournamentContentPanel
            tournament={tournament}
            teams={teams}
            matches={matches}
            standings={standings}
            loading={contentLoading}
            onGenerateMatches={handleGenerateBracket}
            onBracketAssignment={handleBracketAssignment}
            onStartMatch={handleStartMatch}
            onStartAllMatches={handleStartAllMatches}
          />
        </Grid.Col>
      </Grid>
    </div>
  );
}
