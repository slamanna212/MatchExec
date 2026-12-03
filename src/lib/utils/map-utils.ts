/**
 * Map utility functions for cleaning IDs, formatting names, and generating image URLs
 */

/**
 * Remove timestamp suffix from map IDs (format: -timestamp-randomstring)
 * Example: "hanamura-1234567890-abc123" -> "hanamura"
 */
export function cleanMapId(mapId: string): string {
  return mapId.replace(/-\d+-[a-zA-Z0-9]+$/, '');
}

/**
 * Index the maps endpoint's rows by id, also by every mode-specific id.
 *
 * `GET /api/games/:id/maps` lists a game whose maps work in every mode once per map name, under the first mode's id
 * (e.g. `battleisland-nobuild`, mode "All Modes"). A match that picked the same map in another mode stores
 * `battleisland-standard`, which is not in that list, so looking it up by id found nothing and the raw id was shown.
 * Here each such map also gets an entry per mode (never replacing a row that already exists under that id).
 */
export function indexMapsWithModeVariants<T extends { id: string; modeName?: string; modeId?: string | null }>(
  maps: T[],
  modes: ReadonlyArray<{ id: string; name: string }>,
): Record<string, T & { modeName?: string; mode_id?: string }> {
  const byId: Record<string, T & { modeName?: string; mode_id?: string }> = {};
  for (const map of maps) byId[map.id] = map;
  for (const map of maps) {
    if (map.modeName !== 'All Modes') continue; // only the name-deduplicated rows stand for several modes
    // Mode IDs can contain hyphens (e.g. arms-race); remove the whole suffix.
    const sourceModeId = map.modeId ?? modes
      .filter(mode => map.id.endsWith(`-${mode.id}`))
      .sort((a, b) => b.id.length - a.id.length)[0]?.id;
    if (!sourceModeId || !map.id.endsWith(`-${sourceModeId}`)) continue;
    const base = map.id.slice(0, -(sourceModeId.length + 1));
    for (const mode of modes) {
      const key = `${base}-${mode.id}`;
      if (!byId[key]) byId[key] = { ...map, id: key, modeName: mode.name, mode_id: mode.id };
    }
  }
  return byId;
}

/**
 * Generate image URL for a map
 */
export function getMapImageUrl(gameId: string, mapId: string): string {
  const cleanedMapId = cleanMapId(mapId);
  return `/images/games/${gameId}/maps/${cleanedMapId}.jpg`;
}

/**
 * Format map name with fallback to cleaned ID
 */
export function formatMapName(mapId: string, mapName?: string | null): string {
  if (mapName) return mapName;
  const cleanedId = cleanMapId(mapId);
  // Convert snake_case or kebab-case to Title Case
  return cleanedId
    .split(/[-_]/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Drops the custom-game variant rows of a map (`kings-row-deathmatch`, see `customGameModes` in the game data) when
 * the map also has its own row (`kings-row`), so per-map lists (map pool settings, pool counts) show each map once.
 * Games whose maps exist only as mode rows (`supportsAllModes`) keep all of them.
 */
export function withoutModeVariants<T extends { id: string; name: string; modeId?: string | null }>(maps: T[]): T[] {
  const ids = new Set(maps.map((m) => m.id));
  // A variant is `<own row id>-<mode>` where the own row exists (an own id may itself end in its mode: ow2-workshop).
  const isVariant = (m: T) => Boolean(m.modeId) && m.id.endsWith(`-${m.modeId}`) && ids.has(m.id.slice(0, -(m.modeId!.length + 1)));
  return maps.filter((m) => !isVariant(m));
}
