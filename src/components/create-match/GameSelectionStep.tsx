import type { JSX } from 'react';
import { Text, Stack, Grid, Badge } from '@mantine/core';
import type { GameWithIcon } from './useMatchForm';
import { GameCard } from '../shared/GameCard';

interface GameSelectionStepProps {
  games: GameWithIcon[];
  onGameSelect: (gameId: string) => void;
}

export function GameSelectionStep({ games, onGameSelect }: GameSelectionStepProps): JSX.Element {
  return (
    <Stack>
      <Text mb="md">Select the game for your match:</Text>
      <Grid>
        {games.map((game) => (
          <Grid.Col key={game.id} span={{ base: 12, sm: 6 }}>
            <GameCard name={game.name} genre={game.genre} iconUrl={game.iconUrl} color={game.color} onClick={() => onGameSelect(game.id)}>
              <Badge size="xs" variant="light">{game.minPlayers}-{game.maxPlayers} players</Badge>
            </GameCard>
          </Grid.Col>
        ))}
      </Grid>
    </Stack>
  );
}
