import { useState, useCallback, useMemo, memo } from 'react';
import type { JSX } from 'react';
import { useNavigate } from 'react-router';
import { Card, Text, Button, Avatar, Stack, TextInput, Center } from '@mantine/core';
import type { MatchListItem } from '@/shared/types';
import { StageRing } from './StageRing';
import { PageLayout } from './PageLayout';
import { PageHeader } from './PageHeader';
import { IconClockHour3 } from '@tabler/icons-react';
import { SeriesCardLinks } from './series/SeriesCardLinks';
import { usePagedList } from '@/hooks/usePagedList';
import { formatDate } from '@/lib/format-date';
import { EventCard, EventCardSkeletonGrid, EventGrid, EventGridItem, EventRow } from './shared/EventCard';

interface HistoryMatchCardProps {
  match: MatchListItem;
  onViewDetails: (match: MatchListItem) => void;
}

const HistoryMatchCard = memo(({
  match,
  onViewDetails
}: HistoryMatchCardProps) => (
  <EventCard
    variant="history"
    title={match.name}
    subtitle={match.game_name}
    meta={(
      <>
        {match.tournament_name && (
          <Text size="xs" c="violet" fw={500}>
            {match.tournament_name} - Round {match.tournament_round} ({match.tournament_bracket_type})
          </Text>
        )}
        <SeriesCardLinks series={match.series} />
      </>
    )}
    avatar={<Avatar src={match.game_icon} alt={match.game_name} size="md" />}
    ring={<StageRing status={match.status} gameColor={match.game_color} />}
    cover={match.event_image_url}
    coverAlt={`${match.name} event image`}
    description={match.description}
    onClick={() => onViewDetails(match)}
  >
    <EventRow label="Max Participants">{match.max_participants}</EventRow>
    <EventRow label="Completed">{formatDate(match.updated_at)}</EventRow>
  </EventCard>
));

HistoryMatchCard.displayName = 'HistoryMatchCard';

const PAGE_SIZE = 12;

export function MatchHistoryDashboard(): JSX.Element {
  const navigate = useNavigate();
  const { items: matches, loading, loadingMore, hasMore, loadMore } = usePagedList<MatchListItem>(
    (limit, offset) => `/api/matches?status=finished&limit=${limit}&offset=${offset}`, PAGE_SIZE,
  );
  const [searchQuery, setSearchQuery] = useState('');

  const handleViewDetails = useCallback((match: MatchListItem) => {
    navigate(`/matches/history/${match.id}`);
  }, [navigate]);

  // Filter matches based on search query
  const filteredMatches = useMemo(() => {
    return matches.filter(match =>
      match.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      match.game_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      match.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      match.rules?.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [matches, searchQuery]);

  const memoizedMatchCards = useMemo(() => filteredMatches.map((match) => (
    <EventGridItem key={match.id}>
      <HistoryMatchCard match={match} onViewDetails={handleViewDetails} />
    </EventGridItem>
  )), [filteredMatches, handleViewDetails]);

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
        title="Match History"
        subtitle="View results from completed matches"
        action={matches.length > 0 ? (
          <TextInput
            placeholder="Search history..."
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.currentTarget.value)}
            style={{ width: 300 }}
          />
        ) : undefined}
      />

      {matches.length === 0 ? (
        <Card p="xl">
          <Stack align="center">
            <Text size="xl" fw={600}>No completed matches yet</Text>
            <Text c="dimmed" mb="md">
              Completed matches will appear here
            </Text>
            <Button
              component="a"
              href="/matches"
            >
              View Active Matches
            </Button>
          </Stack>
        </Card>
      ) : filteredMatches.length === 0 && searchQuery ? (
        <Card p="xl">
          <Stack align="center">
            <Text size="xl" fw={600}>No matches found</Text>
            <Text c="dimmed" mb="md">
              No completed matches match your search for &quot;{searchQuery}&quot;
            </Text>
            <Button
              component="a"
              href="/matches"
            >
              View Active Matches
            </Button>
          </Stack>
        </Card>
      ) : (
        <>
          <EventGrid>{memoizedMatchCards}</EventGrid>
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