import type { JSX } from 'react';
import { Card, Box, Select, Button } from '@mantine/core';
import { MapTile } from '../shared/MapTile';
import type { GameMode, GameMapWithMode } from './useMatchForm';
import { modeSelectData } from './mode-options';

interface FlexibleMapCardProps {
  map: GameMapWithMode;
  availableModes: GameMode[];
  selectedModeId?: string;
  onModeChange: (modeId: string | null) => void;
  onAddMap: (modeId: string) => void;
}

export function FlexibleMapCard({
  map,
  availableModes,
  selectedModeId,
  onModeChange,
  onAddMap
}: FlexibleMapCardProps): JSX.Element {
  return (
    <Card
      shadow="sm"
      padding={0}
      radius="md"
      withBorder
    >
      <MapTile name={map.name} imageUrl={map.imageUrl} compact />
      <Box p="md">
        <Select
          placeholder="Select mode"
          size="xs"
          data={modeSelectData(availableModes)}
          value={selectedModeId && availableModes.some(m => m.id === selectedModeId) ? selectedModeId : null}
          onChange={onModeChange}
          disabled={availableModes.length === 0}
          mb="xs"
        />
        <Button
          size="xs"
          fullWidth
          disabled={!selectedModeId || !availableModes.some(m => m.id === selectedModeId)}
          onClick={() => selectedModeId && onAddMap(selectedModeId)}
        >
          Add Map
        </Button>
      </Box>
    </Card>
  );
}
