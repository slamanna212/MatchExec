import { useState } from 'react';
import type { JSX } from 'react';
import { Card, Text, Select, Grid, Group, Button } from '@mantine/core';
import type { GameMode, GameMapWithMode } from './useMatchForm';
import { MapCard } from './MapCard';
import { FlexibleMapCard } from './FlexibleMapCard';
import { modeSelectData, scoringTypeLabel, selectableModes } from './mode-options';

interface MapSelectorProps {
  availableModes: GameMode[];
  currentGameSupportsAllModes: boolean;
  allMaps: GameMapWithMode[];
  mapsForMode: GameMapWithMode[];
  selectedMode: string;
  loadingMaps: boolean;
  /** Scoring type of the maps already in the match (see lockedScoringType); only those modes can be added. */
  lockedScoringType?: string | null;
  onModeSelect: (modeId: string) => Promise<void>;
  onMapSelect: (map: GameMapWithMode) => void;
  onFlexibleMapSelect: (map: GameMapWithMode, modeId: string) => void;
  onCancel: () => void;
}

export function MapSelector({
  availableModes,
  currentGameSupportsAllModes,
  allMaps,
  mapsForMode,
  selectedMode,
  loadingMaps,
  lockedScoringType = null,
  onModeSelect,
  onMapSelect,
  onFlexibleMapSelect,
  onCancel
}: MapSelectorProps): JSX.Element {
  const [flexibleModeSelects, setFlexibleModeSelects] = useState<Record<string, string>>({});

  const handleFlexibleModeChange = (mapId: string, modeId: string | null) => {
    if (!modeId) return;
    setFlexibleModeSelects(prev => ({
      ...prev,
      [mapId]: modeId
    }));
  };

  const modes = selectableModes(availableModes, lockedScoringType);
  const hiddenModes = availableModes.length - modes.length;

  return (
    <Card withBorder padding="md" mt="md">
      <Text fw={500} mb="md">Select a Map</Text>

      {lockedScoringType && hiddenModes > 0 && (
        <Text size="sm" c="dimmed" mb="md">
          This match is {scoringTypeLabel(lockedScoringType).toLowerCase()}, so only those modes can be added. Remove
          the selected maps to switch to another kind of mode.
        </Text>
      )}

      {!currentGameSupportsAllModes ? (
        // Traditional mode: select mode first, then maps for that mode
        <>
          <Select
            label="Game Mode"
            placeholder="Choose a game mode"
            data={modeSelectData(modes)}
            value={selectedMode}
            onChange={(value) => value && onModeSelect(value)}
            mb="md"
            disabled={modes.length === 0}
          />

          {selectedMode && (
            <>
              {loadingMaps ? (
                <Text size="sm" c="dimmed">Loading maps...</Text>
              ) : (
                <Grid>
                  {mapsForMode.map((map) => (
                    <Grid.Col key={map.id} span={{ base: 12, sm: 6, md: 4 }}>
                      <MapCard map={map} onClick={() => onMapSelect(map)} />
                    </Grid.Col>
                  ))}
                </Grid>
              )}
            </>
          )}
        </>
      ) : (
        // Flexible mode: show all maps with mode selection for each
        <>
          <Text size="sm" c="dimmed" mb="md">
            Select any map and choose which mode to play on it.
          </Text>
          <Grid>
            {allMaps.map((map, index) => (
              <Grid.Col key={`${map.id}-${index}`} span={{ base: 12, sm: 6, md: 4 }}>
                <FlexibleMapCard
                  map={map}
                  availableModes={modes}
                  selectedModeId={flexibleModeSelects[map.id]}
                  onModeChange={(modeId) => handleFlexibleModeChange(map.id, modeId)}
                  onAddMap={(modeId) => onFlexibleMapSelect(map, modeId)}
                />
              </Grid.Col>
            ))}
          </Grid>
        </>
      )}

      <Group justify="end" mt="md">
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </Group>
    </Card>
  );
}
