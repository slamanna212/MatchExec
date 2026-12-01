import { useState, useCallback, useMemo, memo } from 'react';
import type { JSX } from 'react';
import { useNavigate } from 'react-router';
import { Card, Text, Group, TextInput, Button, Center } from '@mantine/core';
import { IconClockHour3, IconSearch, IconTrophyFilled } from '@tabler/icons-react';
import { EmptyState } from '@/components/EmptyState';
import { PageLayout } from '@/components/PageLayout';
import { PageHeader } from '@/components/PageHeader';
import { StageRing } from '@/components/StageRing';
import { EventCard, EventCardSkeletonGrid, EventGrid, EventGridItem, EventRow } from '@/components/shared/EventCard';
import { usePagedList } from '@/hooks/usePagedList';
import { formatDate } from '@/lib/format-date';
import { statusColor } from '@/lib/status-meta';
import { seriesCover, SeriesAvatar } from './series-dashboard';
import { SERIES_FALLBACK_COLOR, seriesHistoryIdentity, seriesProgress } from './series-shared';
import type { SeriesSummary } from './series-shared';

const PAGE_SIZE = 12;
const CANCELLED_RING_COLOR = `var(--mantine-color-${statusColor('cancelled')}-6)`;
const selectSeries = (body: unknown): SeriesSummary[] => (body as { series?: SeriesSummary[] })?.series ?? [];
const seriesHistoryUrl = (limit: number, offset: number): string => `/api/series?status=complete,cancelled&limit=${limit}&offset=${offset}`;

const HistorySeriesCard = memo(({ series, onViewDetails }: { series: SeriesSummary; onViewDetails: (s: SeriesSummary) => void }) => {
  const identity = seriesHistoryIdentity(series);
  const cancelled = series.status === 'cancelled';
  const accent = identity?.game_color || SERIES_FALLBACK_COLOR;
  const cover = series.event_image_url || identity?.game_cover || null;

  return (
    <EventCard
      variant="history"
      title={series.name}
      subtitle={identity?.game_name}
      avatar={<SeriesAvatar icon={identity?.game_icon} name={identity?.game_name} />}
      ring={(
        <StageRing
          value={cancelled ? seriesProgress(series) : 100}
          gameColor={cancelled ? CANCELLED_RING_COLOR : accent}
        />
      )}
      cover={seriesCover(cover, series.event_count === 0 && !series.event_image_url)}
      grayscaleCover={cancelled}
      coverAlt={`${series.name} cover`}
      onClick={() => onViewDetails(series)}
    >
      <EventRow label="Champion">
        {series.champion ? (
          <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
            <IconTrophyFilled size={14} color="#fab005" style={{ flexShrink: 0 }} />
            <Text size="sm" fw={500} truncate>{series.champion.name}</Text>
          </Group>
        ) : '—'}
      </EventRow>
      <EventRow label="Events">{`${series.completed_event_count} of ${series.event_count}`}</EventRow>
      {series.entrant_type === 'team' && series.entrant_count > 0 && (
        <EventRow label="Teams">{series.entrant_count}</EventRow>
      )}
      <EventRow label="Players">{series.participant_count}</EventRow>
      <EventRow label={cancelled ? 'Cancelled' : 'Completed'}>{formatDate(series.updated_at, '—')}</EventRow>
    </EventCard>
  );
});
HistorySeriesCard.displayName = 'HistorySeriesCard';

export function SeriesHistoryDashboard(): JSX.Element {
  const navigate = useNavigate();
  const { items: series, loading, loadingMore, hasMore, loadMore } = usePagedList<SeriesSummary>(seriesHistoryUrl, PAGE_SIZE, selectSeries);
  const [searchQuery, setSearchQuery] = useState('');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return series;
    return series.filter(s =>
      s.name.toLowerCase().includes(q) ||
      (s.description ?? '').toLowerCase().includes(q) ||
      (s.champion?.name ?? '').toLowerCase().includes(q) ||
      (seriesHistoryIdentity(s)?.game_name ?? '').toLowerCase().includes(q)
    );
  }, [series, searchQuery]);

  const handleViewDetails = useCallback((s: SeriesSummary) => navigate(`/series/${s.id}`), [navigate]);

  const renderBody = (): JSX.Element => {
    if (series.length === 0) {
      return (
        <Card shadow="sm" withBorder>
          <EmptyState
            icon={IconClockHour3}
            title="No finished series yet"
            description="Completed and cancelled series will appear here"
          />
        </Card>
      );
    }
    if (filtered.length === 0) {
      return (
        <Card shadow="sm" withBorder>
          <EmptyState
            icon={IconSearch}
            title="No series found"
            description={`No finished series match your search for "${searchQuery}"`}
          />
        </Card>
      );
    }
    return (
      <>
        <EventGrid>
          {filtered.map((s) => (
            <EventGridItem key={s.id}>
              <HistorySeriesCard series={s} onViewDetails={handleViewDetails} />
            </EventGridItem>
          ))}
        </EventGrid>
        {hasMore && !searchQuery && (
          <Center mt="xl">
            <Button variant="default" loading={loadingMore} onClick={loadMore}>Load More</Button>
          </Center>
        )}
      </>
    );
  };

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
        title="Series History"
        subtitle="View results from completed and cancelled series"
        action={series.length > 0 ? (
          <TextInput
            placeholder="Search history..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.currentTarget.value)}
            style={{ width: 300, maxWidth: '50vw' }}
          />
        ) : undefined}
      />

      {renderBody()}
    </PageLayout>
  );
}
