import { describe, expect, it } from 'vitest';
import { lockedScoringType, modeSelectData, selectableModes } from '@/components/create-match/mode-options';

const modes = [
  { id: 'control', name: 'Control', scoring_type: 'Normal' },
  { id: 'deathmatch', name: 'Deathmatch', scoring_type: 'FFA' },
  { id: 'teamdeathmatch', name: 'Team Deathmatch', scoring_type: 'Normal' },
  { id: 'legacy', name: 'Legacy' }, // no scoring type: Normal
];

describe('mode-options', () => {
  it('locks the scoring type to the first selected map with a known mode', () => {
    expect(lockedScoringType([], modes)).toBeNull();
    expect(lockedScoringType([{ modeId: 'gone' }, { modeId: 'deathmatch' }], modes)).toBe('FFA');
    expect(lockedScoringType([{ modeId: 'legacy' }], modes)).toBe('Normal');
  });

  it('offers only modes of the locked scoring type', () => {
    expect(selectableModes(modes, null)).toHaveLength(4);
    expect(selectableModes(modes, 'FFA').map((m) => m.id)).toEqual(['deathmatch']);
    expect(selectableModes(modes, 'Normal').map((m) => m.id)).toEqual(['control', 'teamdeathmatch', 'legacy']);
  });

  it('groups mixed scoring types and keeps a single type flat', () => {
    expect(modeSelectData(modes)).toEqual([
      { group: 'Team modes', items: [
        { value: 'control', label: 'Control' },
        { value: 'teamdeathmatch', label: 'Team Deathmatch' },
        { value: 'legacy', label: 'Legacy' },
      ] },
      { group: 'Free-for-all', items: [{ value: 'deathmatch', label: 'Deathmatch' }] },
    ]);
    expect(modeSelectData(selectableModes(modes, 'FFA'))).toEqual([{ value: 'deathmatch', label: 'Deathmatch' }]);
  });
});
