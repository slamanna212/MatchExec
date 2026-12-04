import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import type { JSX } from 'react';
import { useNavigate } from 'react-router';
import {
  Stack,
  Group,
  Text,
  Card,
  Badge,
  Button,
  Skeleton,
  Divider,
  SegmentedControl,
  ThemeIcon,
  ActionIcon,
  Popover,
  Tooltip,
  Indicator,
  Tabs,
  Anchor,
  Code,
  Box,
} from '@mantine/core';
import { DatePicker } from '@mantine/dates';
// Date picker styles load with the components that use them (not in the entry bundle)
import {
  IconSwords,
  IconTrophy,
  IconPlayerPlay,
  IconChartBar,
  IconCheck,
  IconX,
  IconRefresh,
  IconBrain,
  IconAlertTriangle,
  IconMap,
  IconRss,
  IconCircleFilled,
  IconHeartbeat,
  IconActivity,
  IconCalendar,
  IconUsersGroup,
  IconDownload,
  IconDatabaseExport,
  IconCalendarEvent,
  IconFlag,
  IconCrown,
} from '@tabler/icons-react';
import { logger } from '@/lib/logger/client';
import { notificationHelper } from '@/lib/notifications';
import type { FeedEvent, FeedResponse } from '@/shared/types';
import { PageHeader } from './PageHeader';
import { PageLayout } from './PageLayout';
import { usePolling } from '@/hooks/usePolling';
import { formatMonthDay, formatRelativeTime } from '@/lib/format-date';
import { apiConditional, apiGet, apiPost, errorMessage } from '@/lib/api';
import { createConditionalFetch } from '@/lib/conditional-fetch';
import classes from './feed-dashboard.module.css';

// ─── Priority config ──────────────────────────────────────────────────────────

const PRIORITY_CONFIG = {
  1: { color: 'red',    label: 'Critical', badgeVariant: 'filled'  as const },
  2: { color: 'orange', label: 'High',     badgeVariant: 'filled'  as const },
  3: { color: 'blue',   label: 'Normal',   badgeVariant: 'light'   as const },
  4: { color: 'gray',   label: 'Low',      badgeVariant: 'outline' as const },
} as const;

// ─── Event type → icon + color ────────────────────────────────────────────────

const EVENT_ICONS: Record<string, { icon: React.ComponentType<{ size: number }>, color: string }> = {
  match_created:            { icon: IconSwords,     color: 'violet'  },
  tournament_created:       { icon: IconTrophy,     color: 'violet'  },
  match_phase_changed:      { icon: IconRefresh,    color: 'blue'    },
  tournament_phase_changed: { icon: IconRefresh,    color: 'blue'    },
  match_started:            { icon: IconPlayerPlay, color: 'green'   },
  tournament_started:       { icon: IconPlayerPlay, color: 'green'   },
  match_scoring_required:              { icon: IconMap,        color: 'blue'    },
  scorecard_player_matching_required:  { icon: IconUsersGroup, color: 'orange'  },
  map_scored:                          { icon: IconChartBar,   color: 'teal'    },
  match_completed:          { icon: IconCheck,      color: 'green'   },
  tournament_completed:     { icon: IconCheck,      color: 'green'   },
  match_cancelled:          { icon: IconX,          color: 'red'     },
  tournament_cancelled:     { icon: IconX,          color: 'red'     },
  series_created:           { icon: IconCalendarEvent, color: 'violet' },
  series_phase_changed:     { icon: IconRefresh,    color: 'blue'    },
  series_started:           { icon: IconPlayerPlay, color: 'green'   },
  series_stage_completed:   { icon: IconFlag,       color: 'teal'    },
  series_completed:         { icon: IconCrown,      color: 'green'   },
  series_cancelled:         { icon: IconX,          color: 'red'     },
  ai_error:                 { icon: IconBrain,      color: 'orange'  },
  health_alert:             { icon: IconHeartbeat,  color: 'red'     },
  update_available:         { icon: IconDownload,   color: 'orange'  },
  backup_failed:            { icon: IconDatabaseExport, color: 'red' },
};

// ─── Utilities ────────────────────────────────────────────────────────────────


// ─── FeedItem (enter animation wrapper) ───────────────────────────────────────

function FeedItem({ isNew, children }: { isNew: boolean; children: React.ReactNode }) {
  // Always render the wrapper so the card is not remounted when the animation class is removed.
  return (
    <Box className={isNew ? classes.enter : undefined}>
      <Box className={isNew ? classes.enterInner : undefined}>{children}</Box>
    </Box>
  );
}

// ─── FeedEventCard ────────────────────────────────────────────────────────────

function FeedEventCard({ event, onDismissed }: { event: FeedEvent; onDismissed?: () => void }) {
  const navigate = useNavigate();
  const [dismissing, setDismissing] = useState(false);
  const p = PRIORITY_CONFIG[event.priority] ?? PRIORITY_CONFIG[4];
  const e = EVENT_ICONS[event.event_type] ?? { icon: IconRss, color: 'gray' };
  const Icon = e.icon;

  const isPlayerMatching = event.event_type === 'scorecard_player_matching_required';
  const isAiError = event.event_type === 'ai_error';
  const hasWarmBg = isPlayerMatching || isAiError;
  const isHealthAlert = event.event_type === 'health_alert';
  const isResolved = isHealthAlert && typeof event.metadata?.resolved_at === 'string';
  const canDismiss = isHealthAlert && event.priority === 1 && !!onDismissed;

  const dismiss = async () => {
    setDismissing(true);
    try {
      await apiPost(`/api/feed/${encodeURIComponent(event.id)}/dismiss`);
      onDismissed?.();
    } catch (err) {
      notificationHelper.error({ title: 'Could not clear alert', message: errorMessage(err, 'Failed to clear the alert') });
    } finally {
      setDismissing(false);
    }
  };


  const navigateTo = event.match_id
    ? `/matches/${event.match_id}`
    : event.tournament_id
    ? `/tournaments/${event.tournament_id}`
    : event.series_id
    ? `/series/${event.series_id}`
    : null;

  return (
    <Card
      withBorder
      padding="sm"
      radius="md"
      className={hasWarmBg ? `${classes.card} ${classes.warm}` : classes.card}
      style={{ '--feed-accent': `var(--mantine-color-${p.color}-6)` }}
    >
      <Group justify="space-between" wrap="nowrap" gap="sm">

        {/* Icon + content */}
        <Group wrap="nowrap" gap="sm" flex={1} miw={0}>
          <ThemeIcon
            size={32}
            radius="md"
            color={e.color}
            variant="light"
            style={{ flexShrink: 0 }}
          >
            <Icon size={15} />
          </ThemeIcon>

          <Stack gap={2} flex={1} miw={0}>
            <Text size="sm" fw={600} truncate>
              {event.title}
            </Text>
            {event.description && (
              <Text size="xs" c="dimmed" lineClamp={1}>
                {event.description}
              </Text>
            )}
          </Stack>
        </Group>

        {/* Right side: timestamp + action */}
        <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
          <Badge
            color={p.color}
            variant="light"
            size="xs"
            className={classes.nowrap}
          >
            {formatRelativeTime(event.created_at)}
          </Badge>

          {isResolved && (
            <Badge color="green" variant="light" size="xs" className={classes.nowrap}>
              Resolved
            </Badge>
          )}

          {canDismiss && (
            <Tooltip label="Clear alert" withArrow>
              <ActionIcon
                variant="subtle"
                color="gray"
                loading={dismissing}
                onClick={dismiss}
                aria-label="Clear alert"
              >
                <IconX size={16} />
              </ActionIcon>
            </Tooltip>
          )}

          {isPlayerMatching && event.match_id && (
            <Button
              size="xs"
              color="orange"
              variant="filled"
              onClick={() => {
                const matchGameId = (event.metadata as Record<string, unknown>)?.matchGameId as string | undefined;
                const dest = matchGameId
                  ? `/matches/${event.match_id}/stats/${matchGameId}`
                  : `/matches/${event.match_id}/stats`;
                navigate(dest);
              }}
              className={classes.pulse}
            >
              Assign Players
            </Button>
          )}

          {!isPlayerMatching && navigateTo && (
            <Button
              size="xs"
              variant="filled"
              color="violet"
              onClick={() => navigate(navigateTo)}
            >
              View
            </Button>
          )}
        </Group>
      </Group>
    </Card>
  );
}

// ─── UpdateAvailableCard ──────────────────────────────────────────────────────

const UPDATE_COMMANDS: { value: string; label: string; command: string; prose?: boolean }[] = [
  { value: 'docker',         label: 'Docker',         command: 'docker pull ghcr.io/slamanna212/matchexec:latest' },
  { value: 'docker-compose', label: 'Docker Compose', command: 'docker compose pull && docker compose down && docker compose up -d' },
  { value: 'kubernetes',     label: 'Kubernetes',     command: 'kubectl rollout restart deployment/matchexec' },
  { value: 'unraid',         label: 'Unraid',         command: 'Open the Docker tab in the Unraid UI, then click Update next to the MatchExec container.', prose: true },
  { value: 'proxmox',        label: 'Proxmox',        command: 'update' },
];

const PLATFORM_TABS: Record<string, string[]> = {
  kubernetes:       ['kubernetes'],
  proxmox:          ['proxmox'],
  'docker':         ['docker', 'docker-compose', 'unraid'],
  'docker-compose': ['docker', 'docker-compose', 'unraid'],
};

function UpdateAvailableCard({ event, platform }: { event: FeedEvent; platform: string | null }) {
  const meta = (event.metadata ?? {}) as Record<string, unknown>;
  const currentVersion = (meta.currentVersion as string) ?? '';
  const latestVersion  = (meta.latestVersion  as string) ?? '';
  const releaseUrl     = (meta.releaseUrl     as string) ?? '';
  const visibleCommands = platform && PLATFORM_TABS[platform]
    ? UPDATE_COMMANDS.filter(c => PLATFORM_TABS[platform].includes(c.value))
    : UPDATE_COMMANDS;
  const defaultTab = visibleCommands[0]?.value ?? 'docker';

  return (
    <Card
      withBorder
      padding="md"
      radius="md"
      className={`${classes.card} ${classes.warm}`}
      style={{ '--feed-accent': 'var(--mantine-color-orange-6)' }}
    >
      <Stack gap="sm">
        {/* Header row */}
        <Group justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <ThemeIcon size={32} radius="md" color="orange" variant="light" style={{ flexShrink: 0 }}>
              <IconDownload size={15} />
            </ThemeIcon>
            <Stack gap={2}>
              <Text size="sm" fw={600}>{event.title}</Text>
              <Group gap={6}>
                <Badge size="xs" color="gray" variant="outline">{currentVersion}</Badge>
                <Text size="xs" c="dimmed">→</Text>
                <Badge size="xs" color="orange" variant="filled">{latestVersion}</Badge>
              </Group>
            </Stack>
          </Group>
          <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
            <Badge color="orange" variant="light" size="xs" className={classes.nowrap}>
              {formatRelativeTime(event.created_at)}
            </Badge>
            {releaseUrl && (
              <Anchor href={releaseUrl} target="_blank" rel="noopener noreferrer" size="xs">
                Release Notes
              </Anchor>
            )}
          </Group>
        </Group>

        {/* Platform update commands */}
        <Tabs defaultValue={defaultTab} variant="pills" radius="sm">
          <Tabs.List>
            {visibleCommands.map(p => (
              <Tabs.Tab key={p.value} value={p.value} fz="12px" py="4px">
                {p.label}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          {visibleCommands.map(p => (
            <Tabs.Panel key={p.value} value={p.value} pt="xs">
              {p.prose ? (
                <Box p="xs" className={classes.prose}>
                  <Text size="xs">{p.command}</Text>
                </Box>
              ) : (
                <Code block fz="12px" className={classes.command}>{p.command}</Code>
              )}
            </Tabs.Panel>
          ))}
        </Tabs>
      </Stack>
    </Card>
  );
}

// ─── FeedDashboard ────────────────────────────────────────────────────────────

export function FeedDashboard(): JSX.Element {
  const [events, setEvents]     = useState<FeedEvent[]>([]);
  const [total, setTotal]       = useState(0);
  const [loading, setLoading]   = useState(true);
  const [filter, setFilter]     = useState('all');
  const [displayLimit, setDisplayLimit] = useState(10);
  const [dateRange, setDateRange] = useState<[Date | null, Date | null]>([null, null]);
  const [detectedPlatform, setDetectedPlatform] = useState<string | null>(null);
  const [cfetch] = useState(createConditionalFetch);
  const seenHealthAlertIds = useRef<Set<string>>(new Set());
  const knownIdsRef = useRef<Set<string> | null>(null);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());

  const fetchEvents = useCallback(async (silent = false, limit = displayLimit, range = dateRange) => {
    try {
      const params = new URLSearchParams({ limit: String(limit) });
      if (range[0]) params.set('date_from', new Date(range[0]).toISOString());
      if (range[1]) {
        const endOfDay = new Date(range[1]);
        endOfDay.setHours(23, 59, 59, 999);
        params.set('date_to', endOfDay.toISOString());
      }

      const hasRange = !!(range[0] || range[1]);
      // Silent polls of the unfiltered feed revalidate with If-None-Match (304 = unchanged).
      const data = await apiConditional<FeedResponse>(cfetch, `/api/feed?${params}`, silent && !hasRange);
      if (!data) return;
      const known = knownIdsRef.current;
      if (silent && known) {
        const fresh = data.events.filter(e => !known.has(e.id)).map(e => e.id);
        if (fresh.length > 0) {
          setNewIds(new Set(fresh));
          setTimeout(() => setNewIds(new Set()), 1500);
        }
      }
      knownIdsRef.current = new Set(data.events.map(e => e.id));
      setEvents(data.events);
      setTotal(data.total);

      // Show toast for new health alerts detected on background polls
      if (silent) {
        for (const event of data.events) {
          if (event.event_type === 'health_alert' && !seenHealthAlertIds.current.has(event.id)) {
            seenHealthAlertIds.current.add(event.id);
            notificationHelper.error({
              title: event.title,
              message: event.description ?? 'A system health alert was triggered.',
              autoClose: false,
              id: `health_alert_${event.id}`,
            });
          }
        }
      } else {
        // On initial load, seed seen IDs without toasting
        for (const event of data.events) {
          if (event.event_type === 'health_alert') {
            seenHealthAlertIds.current.add(event.id);
          }
        }
      }
    } catch (err) {
      logger.error('Error fetching feed:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [displayLimit, dateRange]);

  useEffect(() => { fetchEvents(); }, [fetchEvents]);

  usePolling(() => fetchEvents(true), 15_000);

  useEffect(() => {
    apiGet<{ platform?: string | null }>('/api/version')
      .then(data => { if (data?.platform) setDetectedPlatform(data.platform); })
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    switch (filter) {
      case 'high':        return events.filter(e => e.priority <= 2);
      case 'matches':     return events.filter(e => !!e.match_id);
      case 'tournaments': return events.filter(e => !!e.tournament_id);
      case 'series':      return events.filter(e => !!e.series_id);
      default:            return events;
    }
  }, [events, filter]);

  const critical              = useMemo(() => filtered.filter(e => e.priority === 1), [filtered]);
  const playerMatchingRequired = useMemo(() => filtered.filter(e => e.event_type === 'scorecard_player_matching_required'), [filtered]);
  const updateEvents          = useMemo(() => filtered.filter(e => e.event_type === 'update_available'), [filtered]);
  const regular               = useMemo(() => filtered.filter(e => e.priority > 1 && e.event_type !== 'scorecard_player_matching_required' && e.event_type !== 'update_available'), [filtered]);

  return (
    <>

      <PageLayout>
      <Stack gap="md">

        {/* Header + Filter grouped tightly */}
        <Stack gap="xs">
          <PageHeader
            icon={IconActivity}
            title="Activity Feed"
            subtitle="Real-time events from every part of MatchExec"
            docLink="https://docs.matchexec.com/docs/pages/activity-feed/"
            action={
              <Group gap="sm" align="center" wrap="nowrap">
                <IconCircleFilled size={8} color="var(--mantine-color-green-5)" />

                {/* Date range badge shown when a range is active */}
                {(dateRange[0] || dateRange[1]) && (
                  <Badge
                    variant="light"
                    color="violet"
                    size="sm"
                    radius="sm"
                    rightSection={
                      <ActionIcon
                        size={14}
                        color="violet"
                        variant="transparent"
                        onClick={() => {
                          setDateRange([null, null]);
                          setDisplayLimit(10);
                        }}
                        aria-label="Clear date range"
                      >
                        <IconX size={10} />
                      </ActionIcon>
                    }
                  >
                    {formatMonthDay(dateRange[0], '?')} – {formatMonthDay(dateRange[1], '?')}
                  </Badge>
                )}

                <Popover position="bottom-end" shadow="md" withArrow offset={6}>
                  <Popover.Target>
                    <Tooltip
                      label={(dateRange[0] || dateRange[1]) ? 'Change date range' : 'Filter by date range'}
                      position="bottom"
                      withArrow
                    >
                      <Indicator
                        disabled={!(dateRange[0] || dateRange[1])}
                        color="violet"
                        size={7}
                        offset={3}
                        processing
                      >
                        <ActionIcon
                          variant="filled"
                          color="violet"
                          size="lg"
                          radius="md"
                          aria-label="Filter by date range"
                        >
                          <IconCalendar size={16} />
                        </ActionIcon>
                      </Indicator>
                    </Tooltip>
                  </Popover.Target>
                  <Popover.Dropdown p="xs">
                    <DatePicker
                      type="range"
                      value={dateRange}
                      onChange={(val) => {
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        setDateRange(val as any);
                        setDisplayLimit(10);
                      }}
                      maxDate={new Date()}
                    />
                  </Popover.Dropdown>
                </Popover>
              </Group>
            }
          />

          {/* Filter */}
          <Group justify="center">
            <SegmentedControl
              size="sm"
              value={filter}
              onChange={setFilter}
              data={[
                { value: 'all',         label: 'All'           },
                { value: 'high',        label: 'High Priority' },
                { value: 'matches',     label: 'Matches'       },
                { value: 'tournaments', label: 'Tournaments'   },
                { value: 'series',      label: 'Series'        },
              ]}
            />
          </Group>
        </Stack>

        {/* Loading skeletons */}
        {loading && (
          <Stack gap="xs">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} height={64} radius="md" />
            ))}
          </Stack>
        )}

        {/* Events */}
        {!loading && (
          <Stack gap="xs">
            {/* Critical pinned section */}
            {critical.length > 0 && (
              <>
                <Group gap={6}>
                  <IconAlertTriangle size={13} color="var(--mantine-color-red-6)" />
                  <Text
                    size="xs"
                    fw={700}
                    c="red"
                    tt="uppercase"
                    lts="0.06em"
                  >
                    Requires Attention
                  </Text>
                </Group>
                {critical.map(e => <FeedItem key={e.id} isNew={newIds.has(e.id)}><FeedEventCard event={e} onDismissed={() => fetchEvents(true)} /></FeedItem>)}
                {regular.length > 0 && <Divider my={4} />}
              </>
            )}

            {/* Scorecard Player Assignment section */}
            {playerMatchingRequired.length > 0 && (
              <>
                <Group gap={6}>
                  <IconUsersGroup size={13} color="var(--mantine-color-orange-6)" />
                  <Text
                    size="xs"
                    fw={700}
                    c="orange"
                    tt="uppercase"
                    lts="0.06em"
                  >
                    Scorecard Player Assignment
                  </Text>
                </Group>
                {playerMatchingRequired.map(e => <FeedItem key={e.id} isNew={newIds.has(e.id)}><FeedEventCard event={e} /></FeedItem>)}
                {(regular.length > 0 || updateEvents.length > 0) && <Divider my={4} />}
              </>
            )}

            {/* Update available section */}
            {updateEvents.length > 0 && (
              <>
                <Group gap={6}>
                  <IconDownload size={13} color="var(--mantine-color-orange-6)" />
                  <Text size="xs" fw={700} c="orange" tt="uppercase" lts="0.06em">
                    Update Available
                  </Text>
                </Group>
                {updateEvents.map(e => <FeedItem key={e.id} isNew={newIds.has(e.id)}><UpdateAvailableCard event={e} platform={detectedPlatform} /></FeedItem>)}
                {regular.length > 0 && <Divider my={4} />}
              </>
            )}

            {/* Main list */}
            {regular.map(e => <FeedItem key={e.id} isNew={newIds.has(e.id)}><FeedEventCard event={e} /></FeedItem>)}

            {/* Empty state */}
            {filtered.length === 0 && (
              <Stack align="center" py="xl" gap="xs">
                <IconRss size={36} color="var(--mantine-color-dimmed)" style={{ opacity: 0.35 }} />
                <Text c="dimmed" size="sm">No activity yet</Text>
              </Stack>
            )}

            {/* Load more */}
            {events.length < total && (
              <Group justify="center" mt="sm">
                <Button
                  variant="subtle"
                  color="violet"
                  onClick={() => setDisplayLimit(prev => prev + 10)}
                  loading={loading}
                >
                  Load more ({total - events.length} remaining)
                </Button>
              </Group>
            )}
          </Stack>
        )}
      </Stack>
      </PageLayout>
    </>
  );
}
