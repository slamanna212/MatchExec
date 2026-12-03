import { logger } from '@/lib/logger/client';
import { useState, useCallback } from 'react';
import { useHotkeys } from '@mantine/hooks';
import { useNavigate, useParams } from 'react-router';
import { Skeleton, Text, Stack, Grid, Card, Group, Container, SimpleGrid } from '@mantine/core';
import { modals } from '@mantine/modals';
import type { ReminderData, SignupConfig, MatchWithGameDetails } from '@/shared/types';
import { MatchPageLayout } from '@/components/match-page-layout';
import { useMatchGames } from '@/components/match-details/useMatchGames';
import { useMapCodes } from '@/components/match-details/useMapCodes';
import { useMatchMapDetails } from '@/components/match-details/useMatchMapDetails';
import { useMatchPageData, type MatchParticipant } from '@/components/match-details/useMatchPageData';
import { MatchNotFound } from '@/components/match-details/MatchNotFound';
import { showError } from '@/lib/notifications';
import { formatMapName } from '@/lib/utils/map-utils';
import { usePolling } from '@/hooks/usePolling';
import { useRefreshInterval } from '@/lib/ui-settings-client';
import { createConditionalFetch } from '@/lib/conditional-fetch';
import { apiConditional, apiDelete, apiGet, errorMessage } from '@/lib/api';
import { nextTransition } from '@/lib/status-meta';
import { runStatusTransition } from '@/lib/status-transition';

export default function MatchPage() {
  const { matchId } = useParams() as { matchId: string };
  const navigate = useNavigate();
  const {
    match, setMatch, participants, setParticipants, signupConfig, setSignupConfig, reminders, setReminders, loading, error,
  } = useMatchPageData(matchId);
  const [participantsLoading, setParticipantsLoading] = useState(false);
  const [remindersLoading, setRemindersLoading] = useState(false);
  const refreshInterval = useRefreshInterval(10);
  // Silent polls revalidate with If-None-Match: an unchanged match costs the server one fingerprint query (304).
  const [cfetch] = useState(createConditionalFetch);

  // Custom hooks
  const { matchGames, gamesLoading, refetch: refetchMatchGames } = useMatchGames(match, true);
  const { mapCodes, mapCodesSaving, saveMapCodes, updateMapCode } = useMapCodes(match, true);
  const { mapDetails, mapNotes } = useMatchMapDetails(match?.game_id, match?.id);

  // Fetch participants
  const fetchParticipants = useCallback(async (id: string, silent = false) => {
    if (!silent) setParticipantsLoading(true);
    const url = `/api/matches/${id}/participants`;
    try {
      const data = await apiConditional<{ participants?: MatchParticipant[]; signupConfig?: SignupConfig | null }>(cfetch, url, silent);
      if (!data) return; // 304: unchanged
      setParticipants(data.participants || []);
      setSignupConfig(data.signupConfig || null);
    } catch (err) {
      logger.error('Error fetching participants:', err);
      cfetch.forget(url);
      if (!silent) {
        setParticipants([]);
        setSignupConfig(null);
      }
    } finally {
      if (!silent) setParticipantsLoading(false);
    }
  }, [cfetch, setParticipants, setSignupConfig]);

  // Fetch reminders (not conditional: the reminder list depends on the current time)
  const fetchReminders = useCallback(async (id: string, silent = false) => {
    if (!silent) setRemindersLoading(true);
    try {
      const data = await apiGet<{ reminders?: ReminderData[] }>(`/api/matches/${id}/reminders`);
      setReminders(data.reminders || []);
    } catch (err) {
      logger.error('Error fetching reminders:', err);
      if (!silent) setReminders([]);
    } finally {
      if (!silent) setRemindersLoading(false);
    }
  }, [setReminders]);

  const fetchMatch = useCallback(async (silent = false) => {
    const url = `/api/matches/${matchId}`;
    try {
      // 304: unchanged (and no new match object, so dependent effects don't re-run)
      const data = await apiConditional<MatchWithGameDetails>(cfetch, url, silent);
      if (data) setMatch(data);
    } catch (err) {
      logger.error('Error fetching match:', err);
      cfetch.forget(url);
    }
  }, [matchId, cfetch, setMatch]);

  // Auto-refresh participants, reminders, and match games (paused while the tab is hidden)
  usePolling(() => {
    if (!match) return;
    fetchMatch(true);
    fetchParticipants(match.id, true);
    fetchReminders(match.id, true);
    if (match.status === 'battle') {
      refetchMatchGames();
    }
  }, match && match.status !== 'complete' ? refreshInterval * 1000 : null);

  // Handle status transition
  const handleStatusTransition = useCallback(async (newStatus: string, force = false) => {
    if (!match) return;
    const updated = await runStatusTransition<MatchWithGameDetails>('match', match.id, newStatus, { force });
    if (updated) setMatch(updated);
  }, [match, setMatch]);

  // Handle delete match
  const handleDeleteMatch = useCallback(() => {
    if (!match) return;

    modals.openConfirmModal({
      title: 'Delete Match',
      children: (
        <Stack gap="sm">
          <Text size="sm">Are you sure you want to delete this match? This action cannot be undone.</Text>
          <Text size="sm" c="dimmed">Deleting removes the match from history entirely. Use &quot;End Match&quot; instead to preserve the match record.</Text>
        </Stack>
      ),
      labels: { confirm: 'Delete', cancel: 'Cancel' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await apiDelete(`/api/matches/${match.id}`, undefined, 'Failed to delete match. Please try again.');
          navigate('/matches');
        } catch (err) {
          logger.error('Error deleting match:', err);
          showError(errorMessage(err, 'An error occurred while deleting the match.'));
        }
      },
    });
  }, [match, navigate]);

  // Keyboard shortcut: mod+Enter triggers next state transition
  useHotkeys([
    ['mod+Enter', () => {
      const next = match ? nextTransition('match', match.status) : null;
      if (next) handleStatusTransition(next.status);
    }],
  ]);

  // Render loading state
  if (loading) {
    return (
      <Container size="xl" py="lg" px="xs">
        <Grid gap="lg">
          <Grid.Col span={{ base: 12, md: 4 }}>
            <Stack gap="md">
              <Card withBorder padding="lg" shadow="sm">
                <Stack gap="md">
                  <Group>
                    <Skeleton circle height={50} />
                    <Stack gap="xs" flex={1}>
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
                  {[35, 30, 40, 25].map((w, i) => (
                    <Group key={i} justify="space-between">
                      <Skeleton height={14} width={`${w}%`} />
                      <Skeleton height={14} width="30%" />
                    </Group>
                  ))}
                </Stack>
              </Card>
              <Card withBorder padding="lg" shadow="sm">
                <SimpleGrid cols={2} spacing="xs">
                  <Skeleton height={36} radius="sm" />
                  <Skeleton height={36} radius="sm" />
                  <Skeleton height={36} radius="sm" />
                  <Skeleton height={36} radius="sm" />
                </SimpleGrid>
              </Card>
            </Stack>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 8 }}>
            <Stack gap="md">
              <Group justify="center">
                <Skeleton height={36} width={320} radius="xl" />
              </Group>
              {[1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} height={64} radius="sm" />
              ))}
            </Stack>
          </Grid.Col>
        </Grid>
      </Container>
    );
  }

  // Render error state
  if (error || !match) return <MatchNotFound error={error} />;

  return (
    <>
      <MatchPageLayout
        match={match}
        participants={participants}
        reminders={reminders}
        matchGames={matchGames}
        gamesLoading={gamesLoading}
        mapDetails={mapDetails}
        mapNotes={mapNotes}
        signupConfig={signupConfig}
        mapCodes={mapCodes}
        onMapCodeChange={updateMapCode}
        onMapCodesSave={saveMapCodes}
        mapCodesSaving={mapCodesSaving}
        onAssignPlayers={() => navigate(`/matches/${match.id}/assign`)}
        onDelete={handleDeleteMatch}
        onEdit={() => navigate(`/matches/${match.id}/edit`)}
        onStatusTransition={handleStatusTransition}
        formatMapName={formatMapName}
        showActions={true}
        isHistory={false}
        participantsLoading={participantsLoading}
        remindersLoading={remindersLoading}
        showBreadcrumbs={true}
      />

    </>
  );
}
