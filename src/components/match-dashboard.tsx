import { logger } from '@/lib/logger/client';
import { useState, useEffect, useCallback, useMemo, memo } from 'react';
import type { JSX } from 'react';
import { useNavigate } from 'react-router';
import { Card, Text, Button, Avatar, Group, TextInput } from '@mantine/core';
import type { MatchListItem } from '@/shared/types';

import { IconSwords, IconSearch } from '@tabler/icons-react';
import { StageRing } from './StageRing';
import { EmptyState } from './EmptyState';
import { showError } from '@/lib/notifications';
import { PageLayout } from './PageLayout';
import { PageHeader } from './PageHeader';
import { SeriesCardLinks } from './series/SeriesCardLinks';
import { usePolling } from '@/hooks/usePolling';
import { useRefreshInterval } from '@/lib/ui-settings-client';
import { createConditionalFetch } from '@/lib/conditional-fetch';
import { apiConditional } from '@/lib/api';
import { formatShortDateTime } from '@/lib/format-date';
import { nextTransition } from '@/lib/status-meta';
import { runStatusTransition } from '@/lib/status-transition';
import { EventCard, EventCardButton, EventCardSkeletonGrid, EventGrid, EventGridItem, EventStats } from './shared/EventCard';

interface MatchCardProps {
  match: MatchListItem;
  onViewDetails: (match: MatchListItem) => void;
  onNextPhase: (match: MatchListItem) => void;
  isTransitioning: boolean;
}

const MatchCard = memo(({
  match,
  onViewDetails,
  onNextPhase,
  isTransitioning,
}: MatchCardProps) => {
  const next = nextTransition('match', match.status);
  return (
    <EventCard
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
      accentColor={match.game_color}
      onClick={() => onViewDetails(match)}
      actions={(
        <>
          <EventCardButton color={match.game_color} onClick={() => onViewDetails(match)}>Details</EventCardButton>
          {next && (
            <EventCardButton color={next.color} loading={isTransitioning} onClick={() => onNextPhase(match)}>
              {next.label}
            </EventCardButton>
          )}
        </>
      )}
    >
      <EventStats items={[
        { label: 'Participants', value: `${match.participant_count || 0}/${match.max_participants}` },
        { label: 'Rounds', value: match.rounds ?? 'N/A' },
        { label: 'Starts', value: formatShortDateTime(match.start_date) },
      ]} />
    </EventCard>
  );
}, (prevProps, nextProps) => {
  // Custom comparison to ensure re-render when match status or other critical props change
  return (
    prevProps.match.id === nextProps.match.id &&
    prevProps.match.status === nextProps.match.status &&
    prevProps.match.name === nextProps.match.name &&
    prevProps.match.updated_at === nextProps.match.updated_at &&
    prevProps.match.game_color === nextProps.match.game_color &&
    prevProps.isTransitioning === nextProps.isTransitioning
  );
});

MatchCard.displayName = 'MatchCard';

export function MatchDashboard(): JSX.Element { // NOSONAR typescript:S3776
  const navigate = useNavigate();
  const [matches, setMatches] = useState<MatchListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const refreshInterval = useRefreshInterval(10);
  const [searchQuery, setSearchQuery] = useState('');
  const [transitioning, setTransitioning] = useState<Set<string>>(new Set());
  const [cfetch] = useState(createConditionalFetch);

  /**
   * Check if a match has changed
   */
  const hasMatchChanged = useCallback((match: MatchListItem, prevMatch: MatchListItem | undefined): boolean => {
    if (!prevMatch) return true;
    return (
      match.id !== prevMatch.id ||
      match.status !== prevMatch.status ||
      match.name !== prevMatch.name ||
      match.created_at !== prevMatch.created_at ||
      match.updated_at !== prevMatch.updated_at
    );
  }, []);

  /**
   * Compare matches arrays for changes
   */
  const haveMatchesChanged = useCallback((
    data: MatchListItem[],
    prevMatches: MatchListItem[]
  ): boolean => {
    if (prevMatches.length !== data.length) return true;

    return data.some((match, index) => hasMatchChanged(match, prevMatches[index]));
  }, [hasMatchChanged]);

  const fetchMatches = useCallback(async (silent = false) => {
    try {
      const data = await apiConditional<MatchListItem[]>(cfetch, '/api/matches', silent, 'Failed to load matches');
      if (data) setMatches(prevMatches => (haveMatchesChanged(data, prevMatches) ? data : prevMatches));
    } catch (error) {
      logger.error('Error fetching matches:', error);
      if (!silent) {
        showError('Failed to load matches. Please refresh the page.');
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [cfetch, haveMatchesChanged]);

  useEffect(() => {
    fetchMatches();
  }, [fetchMatches]);

  // Silent auto-refresh at the configured interval (paused while the tab is hidden)
  usePolling(() => fetchMatches(true), refreshInterval * 1000);

  const handleCreateMatch = () => {
    navigate('/matches/create');
  };

  const handleViewDetails = useCallback((match: MatchListItem) => {
    navigate(`/matches/${match.id}`);
  }, [navigate]);

  const handleNextPhase = useCallback(async (match: MatchListItem) => {
    const next = nextTransition('match', match.status);
    if (!next) return;

    setTransitioning(prev => new Set(prev).add(match.id));
    const updated = await runStatusTransition<Partial<MatchListItem>>('match', match.id, next.status);
    if (updated) setMatches(prev => prev.map(m => m.id === match.id ? { ...m, ...updated } : m));
    setTransitioning(prev => {
      const remaining = new Set(prev);
      remaining.delete(match.id);
      return remaining;
    });
  }, []);

  // Filter matches based on search query
  const filteredMatches = useMemo(() => {
    return matches.filter(match =>
      match.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      match.game_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      match.description?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      match.status.toLowerCase().includes(searchQuery.toLowerCase()) ||
      match.rules?.toLowerCase().includes(searchQuery.toLowerCase())
    );
  }, [matches, searchQuery]);

  const memoizedMatchCards = useMemo(() => filteredMatches.map((match) => (
    <EventGridItem key={match.id}>
      <MatchCard
        match={match}
        onViewDetails={handleViewDetails}
        onNextPhase={handleNextPhase}
        isTransitioning={transitioning.has(match.id)}
      />
    </EventGridItem>
  )), [filteredMatches, handleViewDetails, handleNextPhase, transitioning]);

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
        icon={IconSwords}
        title="Matches"
        subtitle="Manage and advance your active matches"
        docLink="https://docs.matchexec.com/docs/matches/match-lifecycle/"
        action={
          <Group gap="sm" wrap="nowrap">
            {matches.length > 0 && (
              <TextInput
                placeholder="Search matches..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.currentTarget.value)}
                style={{ width: 'clamp(150px, 50vw, 300px)', flexShrink: 1 }}
              />
            )}
            <Button size="md" onClick={handleCreateMatch} style={{ flexShrink: 0 }}>
              Create Match
            </Button>
          </Group>
        }
      />

      {matches.length === 0 ? (
        <Card shadow="sm" withBorder>
          <EmptyState
            icon={IconSwords}
            title="No matches yet"
            description="Create a match to get started"
          />
        </Card>
      ) : filteredMatches.length === 0 && searchQuery ? (
        <Card shadow="sm" withBorder>
          <EmptyState
            icon={IconSearch}
            title="No matches found"
            description={`No matches match your search for "${searchQuery}"`}
          />
        </Card>
      ) : (
        <EventGrid>{memoizedMatchCards}</EventGrid>
      )}


    </PageLayout>
  );
}