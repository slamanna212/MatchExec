import type { JSX } from 'react';
import { Center, Container, Stack, Text } from '@mantine/core';

/** Error state for the match pages when the match cannot be loaded. */
export function MatchNotFound({ error }: { error?: string | null }): JSX.Element {
  return (
    <Container>
      <Center style={{ minHeight: '400px' }}>
        <Stack align="center" gap="md">
          <Text size="xl" fw={600} c="red">
            {error || 'Match not found'}
          </Text>
          <Text size="sm" c="dimmed">
            The match you&apos;re looking for doesn&apos;t exist or has been deleted.
          </Text>
        </Stack>
      </Center>
    </Container>
  );
}
