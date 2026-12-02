/**
 * Mode choices for the match map picker. A match has one scoring type (team, FFA or position), so once a map is picked
 * only modes of that scoring type can be added; the server refuses a mix (resolveModeFromMaps).
 */
import type { GameMode, SelectedMapCard } from './useMatchForm';

const GROUP_LABELS: Record<string, string> = { Normal: 'Team modes', FFA: 'Free-for-all', Position: 'Race / ranking' };
const GROUP_ORDER = ['Normal', 'FFA', 'Position'];

const scoringOf = (mode: GameMode): string => mode.scoring_type || 'Normal';

export function scoringTypeLabel(scoringType: string): string {
  return GROUP_LABELS[scoringType] ?? scoringType;
}

/** Scoring type the already selected maps lock the match to, or null when no map (with a known mode) is selected. */
export function lockedScoringType(selectedMaps: ReadonlyArray<Pick<SelectedMapCard, 'modeId'>>, modes: GameMode[]): string | null {
  for (const map of selectedMaps) {
    const mode = modes.find((m) => m.id === map.modeId);
    if (mode) return scoringOf(mode);
  }
  return null;
}

/** Modes that can still be added: all of them, or only those of the locked scoring type. */
export function selectableModes(modes: GameMode[], locked: string | null): GameMode[] {
  return locked ? modes.filter((m) => scoringOf(m) === locked) : modes;
}

type SelectItem = { value: string; label: string };

/**
 * Select data for the modes: a flat list when they share one scoring type, otherwise grouped ("Team modes",
 * "Free-for-all", ...) so it is clear which modes can go together in one match.
 */
export function modeSelectData(modes: GameMode[]): SelectItem[] | Array<{ group: string; items: SelectItem[] }> {
  const types = [...new Set(modes.map(scoringOf))];
  const item = (m: GameMode): SelectItem => ({ value: m.id, label: m.name });
  if (types.length <= 1) return modes.map(item);
  types.sort((a, b) => (GROUP_ORDER.indexOf(a) + 1 || 99) - (GROUP_ORDER.indexOf(b) + 1 || 99));
  return types.map((type) => ({ group: scoringTypeLabel(type), items: modes.filter((m) => scoringOf(m) === type).map(item) }));
}
