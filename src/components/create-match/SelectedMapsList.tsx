import type { JSX } from 'react';
import { Badge, Grid } from '@mantine/core';
import { IconNote, IconX, IconPlus } from '@tabler/icons-react';
import type { SelectedMapCard } from './useMatchForm';
import { MapTile, MapTileAction, MapTileNote } from '../shared/MapTile';
import { AddCard } from '../shared/AddCard';

interface SelectedMapsListProps {
  selectedMaps: SelectedMapCard[];
  showMapSelector: boolean;
  supportsAllModes?: boolean;
  onRemoveMap: (mapId: string) => void;
  onOpenNoteModal: (map: SelectedMapCard) => void;
  onAddMapClick: () => void;
}

export function SelectedMapsList({
  selectedMaps,
  showMapSelector,
  supportsAllModes,
  onRemoveMap,
  onOpenNoteModal,
  onAddMapClick
}: SelectedMapsListProps): JSX.Element {
  return (
    <Grid>
      {selectedMaps.map((map) => (
        <Grid.Col key={map.id} span={{ base: 12, sm: 6, md: 4 }}>
          <MapTile
            name={map.name}
            imageUrl={map.imageUrl}
            actions={(
              <>
                <MapTileAction title="Add/Edit Note" onClick={() => onOpenNoteModal(map)}><IconNote size={14} /></MapTileAction>
                <MapTileAction title="Remove Map" onClick={() => onRemoveMap(map.id)}><IconX size={14} /></MapTileAction>
              </>
            )}
          >
            {!supportsAllModes && <Badge size="xs" radius="sm" color="blue" mt={4}>{map.modeName}</Badge>}
            {map.note && <MapTileNote note={map.note} />}
          </MapTile>
        </Grid.Col>
      ))}

      {!showMapSelector && (
        <Grid.Col span={{ base: 12, sm: 6, md: 4 }}>
          <AddCard icon={<IconPlus />} label="Add Map" minHeight={120} shadow="sm" onClick={onAddMapClick} />
        </Grid.Col>
      )}
    </Grid>
  );
}
