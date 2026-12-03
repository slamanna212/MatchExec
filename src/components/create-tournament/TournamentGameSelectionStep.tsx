import type { JSX } from 'react';
import { Text, Stack, Grid, Group, Badge, Button } from '@mantine/core';
import type { GameWithIcon } from './useTournamentForm';
import { plural } from '@/lib/utils/plural';
import { GameCard } from '../shared/GameCard';

interface TournamentGameSelectionStepProps {
  games: GameWithIcon[];
  onGameSelect: (gameId: string) => void;
  onNext: () => void;
  canProceed: boolean;
}

export function TournamentGameSelectionStep({
  games,
  onGameSelect,
  onNext,
  canProceed
}: TournamentGameSelectionStepProps): JSX.Element {
  return (
    <Stack>
      <Text mb="md">Select the game for your tournament:</Text>
      <Grid>
        {games.map((game) => (
          <Grid.Col key={game.id} span={{ base: 12, sm: 6 }}>
            <GameCard name={game.name} genre={game.genre} iconUrl={game.iconUrl} color={game.color} onClick={() => {
                onGameSelect(game.id);
                onNext();
              }}>
              <Badge size="xs" variant="light">{plural(game.mapCount, 'map')}</Badge>
              <Badge size="xs" variant="light">{plural(game.modeCount, 'mode')}</Badge>
            </GameCard>
          </Grid.Col>
        ))}
      </Grid>

      <Group justify="end" mt="md">
        <Button onClick={onNext} disabled={!canProceed}>
          Next: Event Info
        </Button>
      </Group>
    </Stack>
  );
}
