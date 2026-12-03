import type { JSX, ReactNode } from 'react';
import { Avatar, Card, Text, Box, useMantineTheme } from '@mantine/core';
import { SectionLabel } from '../SectionLabel';
import classes from './ranked-table.module.css';

export interface RankedTableColumn<T> {
  key: string;
  header: ReactNode;
  /** CSS grid track size, e.g. '64px' or '84px'. */
  width: string;
  align?: 'left' | 'center' | 'right';
  render: (row: T) => ReactNode;
}

interface RankedTableProps<T> {
  rows: T[];
  getKey: (row: T) => string;
  getRank: (row: T) => number;
  /** Header label for the main (name) column, e.g. "Player" or "Team". */
  primaryHeader: string;
  renderPrimary: (row: T) => ReactNode;
  columns: RankedTableColumn<T>[];
  /** Minimum table width before it scrolls horizontally (useful with many columns). */
  minWidth?: number;
}

/** Medal colours for first and second (theme colour keys); bronze has no palette shade, see theme.other. */
const RANK_COLORS: Record<number, string> = {
  1: 'yellow.6',
  2: 'gray.5',
};

function RankAvatar({ rank }: { rank: number }): JSX.Element {
  const theme = useMantineTheme();
  const medal = rank === 3 ? theme.other.bronze : RANK_COLORS[rank];
  return medal ? (
    <Avatar size={32} radius="xl" variant="filled" color={medal}>
      <Text size="sm" fw={700} c="white">{rank}</Text>
    </Avatar>
  ) : (
    <Avatar size={32} radius="xl" variant="light" color="violet">
      <Text size="sm" fw={700}>{rank}</Text>
    </Avatar>
  );
}

/**
 * Full-width standings table card shared by series standings, tournament team
 * standings and the cumulative-points leaderboard: Rank · Name · N columns.
 * Top three ranks get gold/silver/bronze avatars and the leader row is tinted.
 */
export function RankedTable<T>({
  rows,
  getKey,
  getRank,
  primaryHeader,
  renderPrimary,
  columns,
  minWidth,
}: RankedTableProps<T>): JSX.Element {
  const template = ['48px', 'minmax(120px, 1fr)', ...columns.map(c => c.width)].join(' ');
  const JUSTIFY = { left: 'start', center: 'center', right: 'end' } as const;
  const justify = (align: 'left' | 'center' | 'right' = 'left') => JUSTIFY[align];

  return (
    <Card withBorder radius="md" padding={0}>
      <Box className={classes.scroller}>
        <Box style={{ minWidth }}>
          <Box className={`${classes.row} ${classes.header}`} style={{ gridTemplateColumns: template }}>
            <SectionLabel>Rank</SectionLabel>
            <SectionLabel>{primaryHeader}</SectionLabel>
            {columns.map(c => (
              <Box key={c.key} ta={c.align ?? 'left'} style={{ justifySelf: justify(c.align) }}>
                <SectionLabel>{c.header}</SectionLabel>
              </Box>
            ))}
          </Box>
          {rows.map(row => {
            const rank = getRank(row);
            return (
              <Box
                key={getKey(row)}
                className={`${classes.row} ${rank === 1 ? classes.leader : ''}`}
                style={{ gridTemplateColumns: template }}
              >
                <RankAvatar rank={rank} />
                <Box miw={0}>{renderPrimary(row)}</Box>
                {columns.map(c => (
                  <Box key={c.key} ta={c.align ?? 'left'} style={{ justifySelf: justify(c.align) }}>
                    {c.render(row)}
                  </Box>
                ))}
              </Box>
            );
          })}
        </Box>
      </Box>
    </Card>
  );
}
