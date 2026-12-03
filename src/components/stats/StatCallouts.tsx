import type { JSX } from 'react';
import { SimpleGrid, Card, Text, Group, Box } from '@mantine/core';
import type { GameStatDefinition } from '@/shared/types';

export interface PlayerStatEntry {
  participantId: string;
  username: string;
  team: 'blue' | 'red' | 'reserve';
  stats: Record<string, number>;
}

const TEAM_COLORS: Record<string, string> = {
  blue: 'var(--mantine-color-blue-5)',
  red: 'var(--mantine-color-red-5)',
  reserve: 'var(--mantine-color-gray-6)',
};

function formatStatValue(value: number, format?: string): string {
  if (format === 'thousands') return `${(value / 1000).toFixed(1)}K`;
  if (format === 'percentage') return `${Math.round(value)}%`;
  return String(Math.round(value));
}

interface Props {
  players: PlayerStatEntry[];
  statDefs: GameStatDefinition[];
}

export function StatCallouts({ players, statDefs }: Props): JSX.Element | null {
  const primaryDefs = statDefs.filter(d => d.is_primary);
  if (!players.length || !primaryDefs.length) return null;

  const callouts = primaryDefs.map(def => {
    let topPlayer: PlayerStatEntry | null = null;
    let topValue = -Infinity;
    for (const p of players) {
      const v = p.stats[def.name] ?? 0;
      if (v > topValue) { topValue = v; topPlayer = p; }
    }
    return { def, player: topPlayer, value: topValue };
  }).filter(c => c.player && c.value > 0);

  if (!callouts.length) return null;

  return (
    <SimpleGrid cols={{ base: 2, sm: 3, md: callouts.length }}>
      {callouts.map(({ def, player, value }) => (
        <Card key={def.id} padding="md" radius="md" bd="none" style={{ boxShadow: '0 0 20px color-mix(in srgb, var(--mantine-color-violet-6) 30%, transparent)' }}>
          <Text size="xs" c="dimmed" tt="uppercase" fw={600} mb={4}>Most {def.display_name}</Text>
          <Text fw={700} size="xl" c={TEAM_COLORS[player!.team] ?? 'gray.6'}>
            {formatStatValue(value, def.format)}
          </Text>
          <Group gap={4} mt={4}>
            <Box w={8} h={8} bdrs="50%" bg={TEAM_COLORS[player!.team] ?? 'gray.6'} style={{ flexShrink: 0 }} />
            <Text size="sm" fw={500}>{player!.username}</Text>
          </Group>
        </Card>
      ))}
    </SimpleGrid>
  );
}
