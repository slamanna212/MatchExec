import { logger } from '@/lib/logger/client';
import { useState, useEffect, useCallback, useMemo, memo } from 'react';
import type { JSX } from 'react';
import { useNavigate } from 'react-router';
import { Card, Text, Button, Avatar, Group, TextInput, Badge } from '@mantine/core';
import { modals } from '@mantine/modals';
import type { TournamentListItem } from '@/shared/types';
import { IconTrophy, IconSearch } from '@tabler/icons-react';
import { StageRing } from './StageRing';
import { SeriesCardLinks } from './series/SeriesCardLinks';
import { EmptyState } from './EmptyState';
import { PageLayout } from './PageLayout';
import { PageHeader } from './PageHeader';
import { usePolling } from '@/hooks/usePolling';
import { useRefreshInterval } from '@/lib/ui-settings-client';
import { createConditionalFetch } from '@/lib/conditional-fetch';
import { apiConditional } from '@/lib/api';
import { formatDate } from '@/lib/format-date';
import { nextTransition, tournamentFormatLabel, transitionColor } from '@/lib/status-meta';
import { generateTournamentBracket, progressTournament, runStatusTransition } from '@/lib/status-transition';
import { EventCard, EventCardButton, EventCardSkeletonGrid, EventGrid, EventGridItem, EventStats } from './shared/EventCard';

interface TournamentCardProps {
  tournament: TournamentListItem;
  onViewDetails: (tournament: TournamentListItem) => void;
  getNextStatusButton: (tournament: TournamentListItem) => React.JSX.Element | null;
}

const TournamentCard = memo(({
  tournament,
  onViewDetails,
  getNextStatusButton
}: TournamentCardProps) => (
  <EventCard
    title={tournament.name}
    subtitle={tournament.game_name}
    meta={<SeriesCardLinks series={tournament.series} />}
    avatar={<Avatar src={tournament.game_icon} alt={tournament.game_name} size="md" />}
    ring={<StageRing status={tournament.status} gameColor={tournament.game_color} type="tournament" />}
    cover={tournament.event_image_url}
    coverAlt={`${tournament.name} event image`}
    description={tournament.description}
    accentColor={tournament.game_color}
    onClick={() => onViewDetails(tournament)}
    actions={(
      <>
        <EventCardButton color={tournament.game_color} onClick={() => onViewDetails(tournament)}>Details</EventCardButton>
        {getNextStatusButton(tournament)}
      </>
    )}
  >
    <EventStats items={[
      { label: 'Format', value: <Badge size="sm" variant="light">{tournamentFormatLabel(tournament.format)}</Badge> },
      { label: 'Participants', value: `${tournament.participant_count || 0}${tournament.max_participants ? ` / ${tournament.max_participants}` : ''}` },
      { label: 'Starts', value: formatDate(tournament.start_time) },
    ]} />
  </EventCard>
));

// Performance optimization for card rendering
TournamentCard.displayName = 'TournamentCard';

export function TournamentDashboard(): JSX.Element {
  const navigate = useNavigate();
  const [tournaments, setTournaments] = useState<TournamentListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const refreshInterval = useRefreshInterval();
  const [cfetch] = useState(createConditionalFetch);

  const fetchTournaments = useCallback(async (silent = false) => {
    try {
      const data = await apiConditional<TournamentListItem[]>(cfetch, '/api/tournaments', silent, 'Failed to load tournaments');
      if (!data) return; // 304: nothing changed
      setTournaments(prevTournaments => {
        // Check if data changed to prevent unnecessary rerenders
        if (prevTournaments.length !== data.length) return data;
        const hasChanges = data.some((tournament, index) => {
          const prevTournament = prevTournaments[index];
          return !prevTournament ||
            tournament.id !== prevTournament.id ||
            tournament.status !== prevTournament.status ||
            tournament.name !== prevTournament.name ||
            tournament.participant_count !== prevTournament.participant_count ||
            tournament.updated_at !== prevTournament.updated_at;
        });
        return hasChanges ? data : prevTournaments;
      });
    } catch (error) {
      logger.error('Error fetching tournaments:', error);
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [cfetch]);

  useEffect(() => {
    fetchTournaments();
  }, [fetchTournaments]);

  // Silent auto-refresh at the configured interval (paused while the tab is hidden)
  usePolling(() => fetchTournaments(true), refreshInterval * 1000);

  const handleCreateTournament = () => {
    navigate('/tournaments/create?step=1');
  };

  const handleViewDetails = useCallback((tournament: TournamentListItem) => {
    navigate(`/tournaments/${tournament.id}`);
  }, [navigate]);

  const handleStatusTransition = async (tournamentId: string, newStatus: string) => {
    const updated = await runStatusTransition<Partial<TournamentListItem>>('tournament', tournamentId, newStatus);
    if (updated) {
      setTournaments(prev => prev.map(tournament =>
        tournament.id === tournamentId ? { ...tournament, ...updated } : tournament
      ));
    }
  };

  const handleProgressTournament = useCallback(async (tournamentId: string) => {
    if (await progressTournament(tournamentId)) void fetchTournaments(true);
  }, [fetchTournaments]);

  const handleGenerateBracket = useCallback(async (tournamentId: string) => {
    if (await generateTournamentBracket(tournamentId)) void fetchTournaments(true);
  }, [fetchTournaments]);

  const getNextStatusButton = useCallback((tournament: TournamentListItem): React.JSX.Element | null => {
    const next = nextTransition('tournament', tournament.status);
    if (!next) return null;
    switch (tournament.status) {
      case 'gather':
        return (
          <EventCardButton
            color={next.color}
            onClick={() => modals.openConfirmModal({
              title: 'Close Signups',
              children: (
                <Text size="sm">
                  Are you sure you want to close signups for &quot;{tournament.name}&quot;? This will prevent new teams from joining the tournament.
                </Text>
              ),
              labels: { confirm: 'Close Signups', cancel: 'Cancel' },
              confirmProps: { color: next.color },
              onConfirm: () => handleStatusTransition(tournament.id, 'assign'),
            })}
          >
            {next.label}
          </EventCardButton>
        );
      case 'assign':
        return tournament.has_bracket
          ? <EventCardButton color={next.color} onClick={() => handleStatusTransition(tournament.id, 'battle')}>{next.label}</EventCardButton>
          : <EventCardButton color={transitionColor('gather')} onClick={() => handleGenerateBracket(tournament.id)}>Generate Bracket</EventCardButton>;
      case 'battle':
        return <EventCardButton color={transitionColor('battle')} onClick={() => handleProgressTournament(tournament.id)}>Next Round</EventCardButton>;
      default:
        return <EventCardButton color={next.color} onClick={() => handleStatusTransition(tournament.id, next.status)}>{next.label}</EventCardButton>;
    }
  }, [handleProgressTournament, handleGenerateBracket]);

  // Filter tournaments based on search query
  const filteredTournaments = useMemo(() => {
    if (!searchQuery.trim()) return tournaments;
    
    const query = searchQuery.toLowerCase();
    return tournaments.filter(tournament => 
      tournament.name.toLowerCase().includes(query) ||
      tournament.game_name?.toLowerCase().includes(query) ||
      tournament.description?.toLowerCase().includes(query)
    );
  }, [tournaments, searchQuery]);

  // Memoize tournament cards for better performance
  const memoizedTournamentCards = useMemo(() => filteredTournaments.map((tournament) => (
    <EventGridItem key={tournament.id}>
      <TournamentCard
        tournament={tournament}
        onViewDetails={handleViewDetails}
        getNextStatusButton={getNextStatusButton}
      />
    </EventGridItem>
  )), [filteredTournaments, handleViewDetails, getNextStatusButton]);

  if (loading) {
    return (
      <PageLayout>
        <EventCardSkeletonGrid />
      </PageLayout>
    );
  }

  return (
    <PageLayout>
      <PageHeader
        icon={IconTrophy}
        title="Tournaments"
        subtitle="Manage and advance your active tournaments"
        docLink="https://docs.matchexec.com/docs/tournaments/tournament-lifecycle/"
        action={
          <Group gap="sm" wrap="nowrap">
            {tournaments.length > 0 && (
              <TextInput
                placeholder="Search tournaments..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.currentTarget.value)}
                style={{ width: 'clamp(150px, 50vw, 300px)', flexShrink: 1 }}
              />
            )}
            <Button size="md" onClick={handleCreateTournament} style={{ flexShrink: 0 }}>
              Create Tournament
            </Button>
          </Group>
        }
      />
      {tournaments.length === 0 ? (
        <Card shadow="sm" radius="md" withBorder>
          <EmptyState
            icon={IconTrophy}
            title="No tournaments yet"
            description="Create a tournament to get started"
          />
        </Card>
      ) : filteredTournaments.length === 0 ? (
        <Card shadow="sm" withBorder>
          <EmptyState
            icon={IconSearch}
            title="No tournaments found"
            description="No tournaments match your search"
          />
        </Card>
      ) : (
        <EventGrid>{memoizedTournamentCards}</EventGrid>
      )}

    </PageLayout>
  );
}