import { useState, useCallback, useMemo, memo } from 'react';
import type { JSX } from 'react';
import { useNavigate } from 'react-router';
import { Text, Button, Avatar, Stack, TextInput, Badge, Center, Card } from '@mantine/core';
import type { TournamentListItem } from '@/shared/types';
import { IconClockHour3 } from '@tabler/icons-react';
import { StageRing } from './StageRing';
import { SeriesCardLinks } from './series/SeriesCardLinks';
import { PageLayout } from './PageLayout';
import { PageHeader } from './PageHeader';
import { usePagedList } from '@/hooks/usePagedList';
import { formatDate } from '@/lib/format-date';
import { tournamentFormatLabel } from '@/lib/status-meta';
import { EventCard, EventCardSkeletonGrid, EventGrid, EventGridItem, EventRow } from './shared/EventCard';

interface HistoryTournamentCardProps {
  tournament: TournamentListItem;
  onViewDetails: (tournament: TournamentListItem) => void;
}

const HistoryTournamentCard = memo(({
  tournament,
  onViewDetails
}: HistoryTournamentCardProps) => (
  <EventCard
    variant="history"
    title={tournament.name}
    subtitle={tournament.game_name}
    meta={<SeriesCardLinks series={tournament.series} />}
    avatar={<Avatar src={tournament.game_icon} alt={tournament.game_name} size="md" />}
    ring={<StageRing status={tournament.status} gameColor={tournament.game_color} type="tournament" />}
    cover={tournament.event_image_url}
    coverAlt={`${tournament.name} event image`}
    description={tournament.description}
    onClick={() => onViewDetails(tournament)}
  >
    <EventRow label="Format"><Badge size="sm" variant="light">{tournamentFormatLabel(tournament.format)}</Badge></EventRow>
    <EventRow label="Participants">
      {`${tournament.participant_count || 0}${tournament.max_participants ? ` / ${tournament.max_participants}` : ''}`}
    </EventRow>
    {tournament.start_time && <EventRow label="Started">{formatDate(tournament.start_time)}</EventRow>}
    <EventRow label="Completed">{formatDate(tournament.updated_at)}</EventRow>
  </EventCard>
));

HistoryTournamentCard.displayName = 'HistoryTournamentCard';

const PAGE_SIZE = 12;

export function TournamentHistoryDashboard(): JSX.Element {
  const navigate = useNavigate();
  const { items: tournaments, loading, loadingMore, hasMore, loadMore } = usePagedList<TournamentListItem>(
    (limit, offset) => `/api/tournaments?status=finished&limit=${limit}&offset=${offset}`, PAGE_SIZE,
  );
  const [searchQuery, setSearchQuery] = useState('');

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

  const handleViewDetails = useCallback((tournament: TournamentListItem) => {
    navigate(`/tournaments/${tournament.id}`);
  }, [navigate]);

  // Memoize tournament card rendering
  const memoizedTournamentCards = useMemo(() => filteredTournaments.map((tournament) => (
    <EventGridItem key={tournament.id}>
      <HistoryTournamentCard tournament={tournament} onViewDetails={handleViewDetails} />
    </EventGridItem>
  )), [filteredTournaments, handleViewDetails]);

  if (loading) {
    return (
      <PageLayout>
        <EventCardSkeletonGrid actions={false} />
      </PageLayout>
    );
  }

  return (
    <PageLayout>
      <PageHeader
        icon={IconClockHour3}
        title="Tournament History"
        subtitle="View results from completed tournaments"
        action={tournaments.length > 0 ? (
          <TextInput
            placeholder="Search history..."
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.currentTarget.value)}
            style={{ width: 300 }}
          />
        ) : undefined}
      />

      {tournaments.length === 0 ? (
        <Card p="xl">
          <Stack align="center">
            <Text size="xl" fw={600}>No completed tournaments yet</Text>
            <Text c="dimmed" mb="md">
              Completed tournaments will appear here
            </Text>
            <Button
              component="a"
              href="/tournaments"
            >
              View Active Tournaments
            </Button>
          </Stack>
        </Card>
      ) : filteredTournaments.length === 0 && searchQuery ? (
        <Card p="xl">
          <Stack align="center">
            <Text size="xl" fw={600}>No tournaments found</Text>
            <Text c="dimmed" mb="md">
              No completed tournaments match your search for &quot;{searchQuery}&quot;
            </Text>
            <Button
              component="a"
              href="/tournaments"
            >
              View Active Tournaments
            </Button>
          </Stack>
        </Card>
      ) : (
        <>
          <EventGrid>{memoizedTournamentCards}</EventGrid>
          {hasMore && !searchQuery && (
            <Center mt="xl">
              <Button
                variant="default"
                loading={loadingMore}
                onClick={loadMore}
              >
                Load More
              </Button>
            </Center>
          )}
        </>
      )}

    </PageLayout>
  );
}