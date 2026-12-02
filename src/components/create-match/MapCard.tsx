import type { JSX } from 'react';
import type { GameMapWithMode } from './useMatchForm';
import { MapTile } from '../shared/MapTile';

interface MapCardProps {
  map: GameMapWithMode;
  onClick: () => void;
}

export function MapCard({ map, onClick }: MapCardProps): JSX.Element {
  return <MapTile name={map.name} imageUrl={map.imageUrl} onClick={onClick} />;
}
