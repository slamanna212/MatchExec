/** Clickable game card for the create match / tournament game pickers. */
import type { JSX, ReactNode } from 'react';
import { Avatar, Box, Card, Group, Text, useMantineTheme } from '@mantine/core';
import { accentCardClass, accentCardStyle } from './accent-card';

interface GameCardProps {
  name: string;
  genre?: string | null;
  iconUrl?: string | null;
  /** Game colour from the game data; tints the border and the hover glow. */
  color?: string | null;
  /** Badges under the genre. */
  children?: ReactNode;
  onClick: () => void;
}

export function GameCard({ name, genre, iconUrl, color, children, onClick }: GameCardProps): JSX.Element {
  const theme = useMantineTheme();
  return (
    <Card
      shadow="sm"
      padding="md"
      radius="md"
      withBorder
      className={accentCardClass}
      style={accentCardStyle(color, theme)}
      onClick={onClick}
    >
      <Group wrap="nowrap">
        <Avatar src={iconUrl} alt={name} size="lg" />
        <Box flex={1} miw={0}>
          <Text fw={600}>{name}</Text>
          {genre && <Text size="sm" c="dimmed">{genre}</Text>}
          {children && <Group gap="xs" mt="xs">{children}</Group>}
        </Box>
      </Group>
    </Card>
  );
}
