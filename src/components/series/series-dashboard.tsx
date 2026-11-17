import { useState, useEffect, useCallback, useMemo, memo } from 'react';
import type { JSX, ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { Card, Text, Button, Group, TextInput, Avatar, ThemeIcon } from '@mantine/core';
import { IconTimeline, IconSearch } from '@tabler/icons-react';
import { EmptyState } from '@/components/EmptyState';
import { PageLayout } from '@/components/PageLayout';
import { PageHeader } from '@/components/PageHeader';
import { StageRing } from '@/components/StageRing';
import { EventCard, EventCardButton, EventCardSkeletonGrid, EventGrid, EventGridItem, EventStats } from '@/components/shared/EventCard';
import { logger } from '@/lib/logger/client';
import { notificationHelper, showError } from '@/lib/notifications';
import { apiGet, apiPost, errorMessage } from '@/lib/api';
import { formatShortDateTime } from '@/lib/format-date';
import { transitionColor } from '@/lib/status-meta';
import { SERIES_FALLBACK_COLOR, seriesIdentity, seriesProgress } from './series-shared';
import type { SeriesSummary } from './series-shared';

const NEXT_STATUS: Partial<Record<SeriesSummary['status'], { status: string; label: string; color: string; loading: string; done: string }>> = {
  created: { status: 'active', label: 'Activate', color: transitionColor('battle'), loading: 'Activating series...', done: 'Series activated!' },
  registration: { status: 'active', label: 'Start season', color: transitionColor('battle'), loading: 'Starting season...', done: 'Season started!' },
  active: { status: 'complete', label: 'Complete', color: transitionColor('complete'), loading: 'Completing series...', done: 'Series completed!' },
};

/**
 * Series card cover: the event image / game cover, or (for a series without events) the violet gradient with the
 * timeline icon. Returns a URL (EventCard renders it with the shared hover zoom) or the gradient element.
 */
export function seriesCover(imageUrl: string | null, dimmed?: boolean): string | null | ReactNode {
  if (!dimmed) return imageUrl;
  return (
    <div
      style={{
        height: 140,
        background: `linear-gradient(135deg, ${SERIES_FALLBACK_COLOR}cc, #4c1d95ee)`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <IconTimeline size={56} color="rgba(255,255,255,0.85)" />
    </div>
  );
}

export function SeriesAvatar({ icon, name, size = 'md' }: { icon: string | null | undefined; name?: string | null; size?: 'md' | 'lg' }): JSX.Element {
  if (icon) return <Avatar src={icon} alt={name ?? ''} size={size} />;
  return (
    <ThemeIcon size={size === 'lg' ? 56 : 38} radius="xl" variant="light" color="violet">
      <IconTimeline size={size === 'lg' ? 28 : 20} />
    </ThemeIcon>
  );
}

function upNextLabel(series: SeriesSummary): string {
  if (series.next_event) return `Up next: ${series.next_event.name ?? 'Untitled event'}`;
  return series.event_count === 0 ? 'No events yet — add a match or tournament' : 'All events finished';
}

interface SeriesCardProps {
  series: SeriesSummary;
  onViewDetails: (s: SeriesSummary) => void;
  onAdvance: (s: SeriesSummary) => void;
  isTransitioning: boolean;
}

const SeriesCard = memo(({ series, onViewDetails, onAdvance, isTransitioning }: SeriesCardProps) => {
  const identity = seriesIdentity(series);
  const accent = identity?.game_color || SERIES_FALLBACK_COLOR;
  const next = NEXT_STATUS[series.status];
  const cover = series.event_image_url || identity?.game_cover || null;

  return (
    <EventCard
      title={series.name}
      subtitle={identity?.game_name}
      meta={<Text size="xs" c="violet" fw={500} lineClamp={1}>{upNextLabel(series)}</Text>}
      avatar={<SeriesAvatar icon={identity?.game_icon} name={identity?.game_name} />}
      ring={<StageRing value={seriesProgress(series)} gameColor={accent} />}
      cover={seriesCover(cover, series.event_count === 0 && !series.event_image_url)}
      coverAlt={`${series.name} cover`}
      description={series.description}
      accentColor={accent}
      onClick={() => onViewDetails(series)}
      actions={(
        <>
          <EventCardButton color={accent} onClick={() => onViewDetails(series)}>Details</EventCardButton>
          {next && (
            <EventCardButton color={next.color} loading={isTransitioning} onClick={() => onAdvance(series)}>
              {next.label}
            </EventCardButton>
          )}
        </>
      )}
    >
      <EventStats items={[
        { label: 'Events', value: `${series.completed_event_count}/${series.event_count}` },
        series.entrant_type === 'team' && series.entrant_count > 0 && { label: 'Teams', value: series.entrant_count },
        { label: 'Players', value: series.participant_count },
        { label: 'Next Event', value: formatShortDateTime(series.next_event?.start_date, '—') },
      ]} />
    </EventCard>
  );
});
SeriesCard.displayName = 'SeriesCard';

export function SeriesDashboard(): JSX.Element {
  const navigate = useNavigate();
  const [series, setSeries] = useState<SeriesSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [transitioning, setTransitioning] = useState<Set<string>>(new Set());

  const fetchSeries = useCallback(async () => {
    try {
      const data = await apiGet<{ series?: SeriesSummary[] }>('/api/series?status=created,registration,active', 'Failed to load series');
      setSeries(data.series ?? []);
    } catch (error) {
      logger.error('Error fetching series:', error);
      showError('Failed to load series. Please refresh the page.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void fetchSeries(); }, [fetchSeries]);

  const handleViewDetails = useCallback((s: SeriesSummary) => navigate(`/series/${s.id}`), [navigate]);

  const handleAdvance = useCallback(async (s: SeriesSummary) => {
    const next = NEXT_STATUS[s.status];
    if (!next) return;
    setTransitioning(prev => new Set(prev).add(s.id));
    const nid = `series-transition-${s.id}`;
    notificationHelper.loading({ id: nid, message: next.loading });
    try {
      await apiPost(`/api/series/${s.id}/transition`, { status: next.status }, 'Failed to update series status');
      notificationHelper.update(nid, { type: 'success', message: next.done });
      await fetchSeries();
    } catch (error) {
      logger.error('Error updating series status:', error);
      notificationHelper.update(nid, { type: 'error', message: errorMessage(error, 'An error occurred while updating the series') });
    } finally {
      setTransitioning(prev => {
        const n = new Set(prev);
        n.delete(s.id);
        return n;
      });
    }
  }, [fetchSeries]);

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return series.filter(s =>
      s.name.toLowerCase().includes(q) ||
      (s.description ?? '').toLowerCase().includes(q) ||
      (seriesIdentity(s)?.game_name ?? '').toLowerCase().includes(q) ||
      s.status.includes(q)
    );
  }, [series, searchQuery]);

  const goCreate = () => navigate('/series/create?step=1');

  const renderBody = (): JSX.Element => {
    if (series.length === 0) {
      return (
        <Card shadow="sm" withBorder>
          <EmptyState
            icon={IconTimeline}
            title="No series yet"
            description="Create a series to run a multi-event championship"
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
            description={`No series match your search for "${searchQuery}"`}
          />
        </Card>
      );
    }
    return (
      <EventGrid>
        {filtered.map((s) => (
          <EventGridItem key={s.id}>
            <SeriesCard
              series={s}
              onViewDetails={handleViewDetails}
              onAdvance={handleAdvance}
              isTransitioning={transitioning.has(s.id)}
            />
          </EventGridItem>
        ))}
      </EventGrid>
    );
  };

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
        icon={IconTimeline}
        title="Series"
        subtitle="Manage and advance your active series"
        action={
          <Group gap="sm" wrap="nowrap">
            {series.length > 0 && (
              <TextInput
                placeholder="Search series..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.currentTarget.value)}
                style={{ width: 'clamp(150px, 50vw, 300px)', flexShrink: 1 }}
              />
            )}
            <Button size="md" onClick={goCreate} style={{ flexShrink: 0 }}>
              Create Series
            </Button>
          </Group>
        }
      />

      {renderBody()}
    </PageLayout>
  );
}
