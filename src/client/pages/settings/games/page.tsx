import { Text, Stack, Skeleton, Progress, SimpleGrid, Box, Paper, Image, Group, useMantineTheme } from '@mantine/core';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { IconDeviceGamepad2 } from '@tabler/icons-react';
import { logger } from '@/lib/logger/client';
import { PageLayout } from '@/components/PageLayout';
import { PageHeader } from '@/components/PageHeader';
import { apiGet } from '@/lib/api';
import { accentCardClass, accentCardStyle } from '@/components/shared/accent-card';
import { withoutModeVariants } from '@/lib/utils/map-utils';

interface Game {
  id: string;
  name: string;
  genre: string;
  developer: string;
  iconUrl: string;
  coverUrl?: string;
  color?: string;
  mapCount: number;
}

interface MapPoolRow {
  id: string;
  name: string;
  modeId?: string | null;
  tournament_enabled?: boolean;
}

export default function GamesSettingsPage() {
  const theme = useMantineTheme();
  const [games, setGames] = useState<Game[]>([]);
  const [pools, setPools] = useState<Record<string, { pool: number; total: number }>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const data = await apiGet<Game[]>('/api/games');
        setGames(data);
        setLoading(false);

        const entries = await Promise.all(data.map(async (game) => {
          try {
            const maps = withoutModeVariants(await apiGet<MapPoolRow[]>(`/api/games/${game.id}/maps`));
            return [game.id, { pool: maps.filter(m => m.tournament_enabled !== false).length, total: maps.length }] as const;
          } catch {
            return [game.id, { pool: game.mapCount, total: game.mapCount }] as const;
          }
        }));
        setPools(Object.fromEntries(entries));
      } catch (error) {
        logger.error('Error fetching games:', error);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, []);

  return (
    <PageLayout>
      <Stack gap="lg">
        <PageHeader
          icon={IconDeviceGamepad2}
          title="Games"
          subtitle="Choose which maps each game can use in tournaments and series"
          breadcrumbs={[{ title: 'Settings', href: '/settings' }]}
        />

        <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
          {loading
            ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} height={135} radius="md" />)
            : games.map((game) => {
              const p = pools[game.id];
              const total = p?.total ?? game.mapCount;
              const pool = p?.pool ?? total;
              const pct = total > 0 ? Math.round((pool / total) * 100) : 0;
              return (
                <Paper
                  key={game.id}
                  component={Link}
                  to={`/settings/games/${game.id}`}
                  withBorder
                  radius="md"
                  display="flex"
                  className={accentCardClass}
                  style={{ ...accentCardStyle(game.color, theme), overflow: 'hidden' }}
                >
                  {game.coverUrl ? (
                    <Image src={game.coverUrl} alt="" loading="lazy" w={90} h={135} fit="cover" style={{ flexShrink: 0 }} />
                  ) : (
                    <Box w={90} h={135} bg="dark.5" style={{ flexShrink: 0 }} />
                  )}
                  <Stack gap={6} p="sm" flex={1} miw={0}>
                    <Group gap={10} wrap="nowrap">
                      {game.iconUrl && <Image src={game.iconUrl} alt="" w={28} h={28} fit="contain" style={{ flexShrink: 0 }} />}
                      <Text fw={600} size="sm" lh={1.25}>{game.name}</Text>
                    </Group>
                    <Text size="xs" c="dimmed">{game.genre} · {game.developer}</Text>
                    <Stack gap={6} mt="auto">
                      <Progress value={pct} size={4} color={game.color || 'gray.6'} />
                      <Text size="xs" c="dimmed">{pool} of {total} maps in pool</Text>
                    </Stack>
                  </Stack>
                </Paper>
              );
            })}
        </SimpleGrid>
      </Stack>
    </PageLayout>
  );
}
