import type { JSX } from 'react';
import { Alert, Group, Loader, Text } from '@mantine/core';
import { IconMap } from '@tabler/icons-react';

/** Loading / error / empty states shared by the map scoring panels (team, FFA). */
export function ScoringLoadingState(): JSX.Element {
  return (
    <Group justify="center" p="xl">
      <Loader size="md" />
      <Text>Loading match maps...</Text>
    </Group>
  );
}

export function ScoringErrorState({ error }: { error: string }): JSX.Element {
  return (
    <Alert color="red" icon={<IconMap size={16} />}>
      {error}
    </Alert>
  );
}

export function ScoringEmptyState(): JSX.Element {
  return (
    <Alert color="yellow" icon={<IconMap size={16} />}>
      No maps found for this match. Please check the match configuration.
    </Alert>
  );
}
