import { useEffect, useState } from 'react';
import { logger } from '@/lib/logger/client';
import { apiGet } from '@/lib/api';
import { cleanMapId, indexMapsWithModeVariants } from '@/lib/utils/map-utils';

export interface MapDetail {
  name: string;
  imageUrl?: string;
  modeName?: string;
  location?: string;
  note?: string;
}

interface GameMapRow { id: string; name: string; imageUrl?: string; modeName?: string; modeId?: string | null; location?: string }

/**
 * Map display data for a match page: the game's maps keyed by id (with per-mode variants for games that allow every
 * mode on every map) plus the match's map notes. Notes are keyed by the match's own (timestamped) map ids, so each of
 * those also gets a copy of its base map's details.
 */
export function useMatchMapDetails(gameId: string | undefined, matchId: string | undefined): {
  mapDetails: Record<string, MapDetail>;
  mapNotes: Record<string, string>;
} {
  const [mapDetails, setMapDetails] = useState<Record<string, MapDetail>>({});
  const [mapNotes, setMapNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!gameId || !matchId) return undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const [game, maps, notesBody] = await Promise.all([
          apiGet<{ supportsAllModes?: boolean }>(`/api/games/${gameId}`).catch(() => null),
          apiGet<GameMapRow[]>(`/api/games/${gameId}/maps`),
          apiGet<{ notes?: Record<string, string> }>(`/api/matches/${matchId}/map-notes`).catch(() => ({ notes: {} })),
        ]);
        const modes = game?.supportsAllModes ? await apiGet<Array<{ id: string; name: string }>>(`/api/games/${gameId}/modes`).catch(() => []) : [];
        const details: Record<string, MapDetail> = { ...indexMapsWithModeVariants(maps, modes) };
        const notes = notesBody?.notes ?? {};
        for (const timestampedMapId of Object.keys(notes)) {
          const base = details[cleanMapId(timestampedMapId)];
          if (!details[timestampedMapId] && base) details[timestampedMapId] = { ...base };
        }
        if (cancelled) return;
        setMapDetails(details);
        setMapNotes(notes);
      } catch (error) {
        logger.error('Error loading map details:', error);
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [gameId, matchId]);

  return { mapDetails, mapNotes };
}
