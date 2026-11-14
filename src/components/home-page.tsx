import { Card, Text, Stack, Group, Button, useMantineColorScheme, SimpleGrid, Table, Badge, Avatar, Skeleton } from '@mantine/core';
import { useNavigate } from 'react-router';
import { useEffect, useState, useMemo } from 'react';
import type { JSX } from 'react';
import { IconTrophy, IconSwords, IconUsers, IconCornerDownRight, IconChevronLeft, IconChevronRight, IconLayoutDashboard, IconTimeline } from '@tabler/icons-react';
import { motion } from 'framer-motion';
import { AnimatedCounter } from './AnimatedCounter';

import { logger } from '@/lib/logger/client';
import { StageRing } from './StageRing';
import { PageLayout } from './PageLayout';
import { PageHeader } from './PageHeader';
import { isUnscheduled, UNSCHEDULED_LABEL } from '@/shared/schedule';
import { buildMissionControlRows, type MatchItem, type SeriesItem, type TournamentItem } from './mission-control-rows';

interface Stats {
  totalMatches: number;
  totalTournaments: number;
  totalSignups: number;
}

interface StatItem {
  title: string;
  value: number;
  icon: typeof IconSwords;
  color: string;
}

function getStatusBadge(status: string) {
  switch (status) {
    case 'battle':
      return (
        <Badge color="orange" variant="filled" size="sm" style={{ overflow: 'visible' }}>
          <span className="live-pulse-dot" style={{ color: 'white' }} />
          Battle
        </Badge>
      );
    case 'gather':
      return <Badge color="green" variant="filled" size="sm">Signups Open</Badge>;
    case 'assign':
      return <Badge color="yellow" variant="filled" size="sm">Assigning</Badge>;
    case 'created':
      return <Badge color="gray" variant="filled" size="sm">Created</Badge>;
    case 'registration':
      return <Badge color="green" variant="filled" size="sm">Registration</Badge>;
    case 'active':
      return <Badge color="violet" variant="filled" size="sm">Active</Badge>;
    default:
      return <Badge color="gray" variant="light" size="sm">{status}</Badge>;
  }
}

function formatDate(dateStr?: string) {
  if (!dateStr) return '—';
  if (isUnscheduled(dateStr)) return UNSCHEDULED_LABEL;
  const date = new Date(dateStr);
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function HomePage(): JSX.Element {
  const navigate = useNavigate();
  const { colorScheme } = useMantineColorScheme();
  const [stats, setStats] = useState<Stats>({ totalMatches: 0, totalTournaments: 0, totalSignups: 0 });
  const [matches, setMatches] = useState<MatchItem[]>([]);
  const [tournaments, setTournaments] = useState<TournamentItem[]>([]);
  const [series, setSeries] = useState<SeriesItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch('/api/stats').then(res => res.json()),
      fetch('/api/matches').then(res => res.json()),
      fetch('/api/tournaments').then(res => res.json()),
      // A failed series request only drops the series rows; matches and tournaments still show.
      fetch('/api/series?status=created,registration,active').then(res => res.json()).catch((err: unknown) => {
        logger.error('Failed to load series for homepage:', err);
        return { series: [] };
      }),
    ])
      .then(([statsData, matchesData, tournamentsData, seriesData]) => {
        setStats(statsData);
        setMatches(Array.isArray(matchesData) ? matchesData : []);
        setTournaments(Array.isArray(tournamentsData) ? tournamentsData : []);
        setSeries(Array.isArray(seriesData?.series) ? seriesData.series : []);
        setLoading(false);
      })
      .catch(err => {
        logger.error('Failed to load homepage data:', err);
        setLoading(false);
      });
  }, []);

  const missionControlRows = useMemo(
    () => buildMissionControlRows(matches, tournaments, series),
    [matches, tournaments, series]
  );

  const ROWS_PER_PAGE = 8;
  const [mcPage, setMcPage] = useState(0);
  const totalPages = Math.max(1, Math.ceil(missionControlRows.length / ROWS_PER_PAGE));
  // Clamp page to valid range when data changes (e.g. items removed)
  const safePage = mcPage >= totalPages ? 0 : mcPage;
  const pagedRows = missionControlRows.slice(safePage * ROWS_PER_PAGE, (safePage + 1) * ROWS_PER_PAGE);

  const statItems = [
    {
      title: 'Total Matches',
      value: stats.totalMatches,
      icon: IconSwords,
      color: '#06B6D4'
    },
    {
      title: 'Total Tournaments',
      value: stats.totalTournaments,
      icon: IconTrophy,
      color: '#4895EF'
    },
    {
      title: 'Total Signups',
      value: stats.totalSignups,
      icon: IconUsers,
      color: '#763c62'
    }
  ];

  const containerVariants = {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren: 0.15
      }
    }
  };

  const itemVariants = {
    hidden: { opacity: 0, y: 20 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: 0.5
      }
    }
  };

  return (
    <PageLayout>
      <Stack gap="lg">
        <PageHeader icon={IconLayoutDashboard} title="Home" subtitle="Active matches, tournaments, series, and overall stats" docLink="https://docs.matchexec.com/docs/getting-started/at-a-glance/#homepage" />
        {/* Mission Control Card */}
        <Card
          shadow={colorScheme === 'light' ? 'lg' : 'sm'}
          p={{ base: 'xs', md: 'xl' }}
          radius="md"
          withBorder
          bg={colorScheme === 'light' ? 'white' : undefined}
          style={{
            borderColor: colorScheme === 'light' ? 'var(--mantine-color-gray-3)' : undefined,
          }}
        >
          <Stack gap="md">
            <Text size="xl" fw={700}>Mission Control</Text>

            <Table horizontalSpacing="md" verticalSpacing="xs" striped highlightOnHover stripedColor={colorScheme === 'dark' ? 'rgba(255,255,255,0.04)' : undefined}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Name</Table.Th>
                  <Table.Th style={{ width: 56, textAlign: 'center' }}>Stage</Table.Th>
                  <Table.Th className="hidden md:table-cell" style={{ width: 130 }}>Status</Table.Th>
                  <Table.Th className="hidden md:table-cell" style={{ width: 70, textAlign: 'center' }}>Players</Table.Th>
                  <Table.Th className="hidden md:table-cell" style={{ width: 140 }}>Start</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {loading && Array.from({ length: 8 }).map((_, i) => (
                  <Table.Tr key={`sk-${i}`}>
                    <Table.Td><Skeleton height={18} /></Table.Td>
                    <Table.Td style={{ width: 56, textAlign: 'center' }}><Skeleton height={18} width={28} mx="auto" /></Table.Td>
                    <Table.Td className="hidden md:table-cell"><Skeleton height={18} /></Table.Td>
                    <Table.Td className="hidden md:table-cell"><Skeleton height={18} /></Table.Td>
                    <Table.Td className="hidden md:table-cell"><Skeleton height={18} /></Table.Td>
                  </Table.Tr>
                ))}
                {!loading && pagedRows.length > 0 ? (
                  pagedRows.map((row) => (
                    <Table.Tr
                      key={row.key}
                      style={{ cursor: 'pointer' }}
                      onClick={() => navigate(row.navigateTo)}
                    >
                      <Table.Td>
                        <Group gap="sm" wrap="nowrap">
                          {row.game_icon ? (
                            <Avatar src={row.game_icon} size={24} radius="sm" style={{ flexShrink: 0 }} />
                          ) : null}
                          {row.depth > 0 && (
                            <IconCornerDownRight size={16} style={{ color: 'var(--mantine-color-dimmed)', flexShrink: 0, marginLeft: (row.depth - 1) * 20 }} />
                          )}
                          {row.type === 'series' && (
                            <IconTimeline size={16} style={{ color: 'var(--mantine-color-violet-6)', flexShrink: 0 }} />
                          )}
                          {row.type === 'tournament' && (
                            <IconTrophy size={16} style={{ color: 'var(--mantine-color-yellow-6)', flexShrink: 0 }} />
                          )}
                          <Text size="sm" lineClamp={1}>{row.name}</Text>
                        </Group>
                      </Table.Td>
                      <Table.Td style={{ textAlign: 'center' }}>
                        {row.type === 'series' ? (
                          <StageRing value={row.progress ?? 0} gameColor={row.game_color} size={28} thickness={3} />
                        ) : (
                          <StageRing status={row.status} gameColor={row.game_color} type={row.type} size={28} thickness={3} />
                        )}
                      </Table.Td>
                      <Table.Td className="hidden md:table-cell">{getStatusBadge(row.status)}</Table.Td>
                      <Table.Td className="hidden md:table-cell" style={{ textAlign: 'center' }}>
                        <Text size="sm" c="dimmed">
                          {row.participant_count ?? 0}{row.max_participants ? `/${row.max_participants}` : ''}
                        </Text>
                      </Table.Td>
                      <Table.Td className="hidden md:table-cell"><Text size="sm" c="dimmed">{formatDate(row.start_time)}</Text></Table.Td>
                    </Table.Tr>
                  ))
                ) : null}
                {/* Always show at least 1 row when not loading */}
                {!loading && pagedRows.length === 0 && (
                  <Table.Tr>
                    <Table.Td><Text size="sm" c="dimmed">&nbsp;</Text></Table.Td>
                    <Table.Td />
                    <Table.Td className="hidden md:table-cell" />
                    <Table.Td className="hidden md:table-cell" />
                    <Table.Td className="hidden md:table-cell" />
                  </Table.Tr>
                )}
              </Table.Tbody>
            </Table>

            {totalPages > 1 && (
              <Group justify="center" gap="sm">
                <Button
                  size="xs"
                  variant="subtle"
                  disabled={mcPage === 0}
                  onClick={() => setMcPage(p => p - 1)}
                  leftSection={<IconChevronLeft size={14} />}
                >
                  Back
                </Button>
                <Text size="sm" c="dimmed">{mcPage + 1} / {totalPages}</Text>
                <Button
                  size="xs"
                  variant="subtle"
                  disabled={mcPage >= totalPages - 1}
                  onClick={() => setMcPage(p => p + 1)}
                  rightSection={<IconChevronRight size={14} />}
                >
                  Next
                </Button>
              </Group>
            )}
          </Stack>
        </Card>

        {/* Stats Section */}
        <motion.div
          variants={containerVariants}
          initial="hidden"
          animate="visible"
        >
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="lg">
            {statItems.map((stat: StatItem) => {
              const Icon = stat.icon;
              return (
                <motion.div key={stat.title} variants={itemVariants}>
                  <Card
                key={stat.title}
                shadow={colorScheme === 'light' ? 'lg' : 'sm'}
                p="lg"
                radius="md"
                withBorder
                bg={colorScheme === 'light' ? 'white' : undefined}
                style={{
                  borderColor: colorScheme === 'light' ? 'var(--mantine-color-gray-3)' : `${stat.color}22`,
                  transition: 'all 0.25s ease',
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.transform = 'translateY(-3px)';
                  e.currentTarget.style.boxShadow = `0 8px 24px ${stat.color}33`;
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.transform = '';
                  e.currentTarget.style.boxShadow = '';
                }}
              >
                <Group justify="space-between">
                  <div>
                    <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
                      {stat.title}
                    </Text>
                    {loading ? (
                      <Skeleton height={28} width={60} mt="xs" />
                    ) : (
                      <Text
                        fw={800}
                        size="xl"
                        mt="xs"
                        style={{
                          background: `linear-gradient(135deg, ${stat.color}, ${stat.color}99)`,
                          WebkitBackgroundClip: 'text',
                          WebkitTextFillColor: 'transparent',
                          backgroundClip: 'text',
                          fontFamily: 'var(--font-outfit, sans-serif)',
                          fontSize: '1.75rem',
                        }}
                      >
                        <AnimatedCounter value={stat.value} />
                      </Text>
                    )}
                  </div>
                  <div
                    style={{
                      background: `linear-gradient(135deg, ${stat.color}33, ${stat.color}11)`,
                      border: `1px solid ${stat.color}44`,
                      borderRadius: '12px',
                      padding: '10px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon size={28} stroke={1.5} style={{ color: stat.color }} />
                  </div>
                </Group>
                  </Card>
                </motion.div>
              );
            })}
          </SimpleGrid>
        </motion.div>
      </Stack>
    </PageLayout>
  );
}
