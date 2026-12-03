import type { JSX } from 'react';
import { Card, Text, Stack, Box, Flex } from '@mantine/core';
import type { GameStatDefinition } from '@/shared/types';
import type { PlayerStatEntry } from './StatCallouts';

const DONUT_STAT_NAMES = new Set(['damage', 'healing', 'damage_mitigated', 'damage_blocked']);
const TEAM_COLORS = { blue: 'var(--mantine-color-blue-5)', red: 'var(--mantine-color-red-5)' };

function formatStatValue(value: number, format?: string): string {
  if (format === 'thousands') return `${(value / 1000).toFixed(1)}K`;
  if (format === 'percentage') return `${Math.round(value)}%`;
  return String(Math.round(value));
}

interface Props {
  players: PlayerStatEntry[];
  statDefs: GameStatDefinition[];
}

export function TeamDonutCharts({ players, statDefs }: Props): JSX.Element | null {
  const bluePlayers = players.filter(p => p.team === 'blue');
  const redPlayers = players.filter(p => p.team === 'red');

  const charts = statDefs
    .filter(def => DONUT_STAT_NAMES.has(def.name))
    .map(def => {
      const blueTotal = bluePlayers.reduce((s, p) => s + (p.stats[def.name] ?? 0), 0);
      const redTotal = redPlayers.reduce((s, p) => s + (p.stats[def.name] ?? 0), 0);
      return { def, blueTotal, redTotal };
    })
    .filter(({ blueTotal, redTotal }) => blueTotal > 0 || redTotal > 0);

  if (!charts.length) return null;

  return (
    <Card withBorder shadow="sm" padding="lg" radius="md">
      {/* Column headers */}
      <Box display="grid" mb="12px" style={{ gridTemplateColumns: '88px 72px 1fr 72px', gap: '10px', alignItems: 'center' }}>
        <Box />
        <Text size="xs" fw={700} tt="uppercase" ta="right" c={TEAM_COLORS.red}>Red</Text>
        <Box />
        <Text size="xs" fw={700} tt="uppercase" ta="left" c={TEAM_COLORS.blue}>Blue</Text>
      </Box>

      <Stack gap="sm">
        {charts.map(({ def, redTotal, blueTotal }) => {
          const total = redTotal + blueTotal;
          const redPct = total > 0 ? (redTotal / total) * 100 : 50;
          const bluePct = 100 - redPct;

          return (
            <Box key={def.id} display="grid" style={{ gridTemplateColumns: '88px 72px 1fr 72px', gap: '10px', alignItems: 'center' }}>
              <Text size="xs" tt="uppercase" fw={600} ta="right" c="dimmed" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {def.display_name}
              </Text>
              <Text size="sm" fw={700} ta="right" c={TEAM_COLORS.red}>
                {formatStatValue(redTotal, def.format)}
              </Text>
              <Flex h="10px" bdrs="5px" bg="var(--mantine-color-default-hover)" style={{ overflow: 'hidden' }}>
                <Box w={`${redPct}%`} bg={TEAM_COLORS.red} />
                <Box w={`${bluePct}%`} bg={TEAM_COLORS.blue} />
              </Flex>
              <Text size="sm" fw={700} ta="left" c={TEAM_COLORS.blue}>
                {formatStatValue(blueTotal, def.format)}
              </Text>
            </Box>
          );
        })}
      </Stack>
    </Card>
  );
}
