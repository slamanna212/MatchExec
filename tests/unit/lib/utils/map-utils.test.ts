import { describe, it, expect } from 'vitest';
import { cleanMapId, getMapImageUrl, formatMapName, withoutModeVariants } from '../../../../src/lib/utils/map-utils';

describe('cleanMapId — edge cases', () => {
  it('empty string stays empty', () => {
    expect(cleanMapId('')).toBe('');
  });

  it('single word without suffix unchanged', () => {
    expect(cleanMapId('nepal')).toBe('nepal');
  });

  it('numeric-only suffix still stripped', () => {
    // regex: -\d+-[a-zA-Z0-9]+$
    expect(cleanMapId('map-1234567890-abc')).toBe('map');
  });

  it('only digits after dash are NOT stripped (no trailing alnum group)', () => {
    // "-1234" alone doesn't match pattern — no random suffix
    expect(cleanMapId('hanamura-1234')).toBe('hanamura-1234');
  });

  it('prefix with multiple hyphens strips only the last timestamp suffix', () => {
    expect(cleanMapId('king-of-the-hill-1700000000-x1y2')).toBe('king-of-the-hill');
  });

  it('uppercase letters in alnum suffix are stripped', () => {
    expect(cleanMapId('map-1711234567-ABCdef')).toBe('map');
  });
});

describe('getMapImageUrl — edge cases', () => {
  it('gameId with slashes is not sanitized (caller responsibility)', () => {
    const url = getMapImageUrl('ow2', 'hanamura');
    expect(url).toBe('/images/games/ow2/maps/hanamura.jpg');
  });

  it('empty gameId produces double-slash path', () => {
    const url = getMapImageUrl('', 'hanamura');
    expect(url).toBe('/images/games//maps/hanamura.jpg');
  });

  it('mapId with timestamp suffix is cleaned', () => {
    const url = getMapImageUrl('valorant', 'ascent-1700000000-abc');
    expect(url).toBe('/images/games/valorant/maps/ascent.jpg');
  });
});

describe('formatMapName — edge cases', () => {
  it('single uppercase word preserves case from ID', () => {
    expect(formatMapName('nepal')).toBe('Nepal');
  });

  it('empty string ID returns empty string', () => {
    expect(formatMapName('')).toBe('');
  });

  it('empty string mapName falls back to ID formatting', () => {
    expect(formatMapName('hanamura', '')).toBe('Hanamura');
  });

  it('mapName with spaces is returned unchanged', () => {
    expect(formatMapName('any-id', 'King Row')).toBe('King Row');
  });

  it('mixed snake and kebab in ID formats correctly', () => {
    // splits on [-_], so snake_kebab-mix → Snake Kebab Mix
    expect(formatMapName('snake_kebab-mix')).toBe('Snake Kebab Mix');
  });

  it('ID with timestamp suffix strips before formatting', () => {
    expect(formatMapName('hanamura-1700000000-abc')).toBe('Hanamura');
  });
});


describe('withoutModeVariants', () => {
  it('drops custom-game variant rows of maps that have their own row', () => {
    const maps = [
      { id: 'kings-row', name: "King's Row", modeId: 'hybrid' },
      { id: 'kings-row-deathmatch', name: "King's Row", modeId: 'deathmatch' },
      { id: 'kings-row-teamdeathmatch', name: "King's Row", modeId: 'teamdeathmatch' },
      { id: 'petra', name: 'Petra', modeId: 'deathmatch' },
      { id: 'petra-elimination', name: 'Petra', modeId: 'elimination' },
      // own id that happens to end in its own mode
      { id: 'ow2-workshop', name: 'Workshop Map', modeId: 'workshop' },
      { id: 'ow2-workshop-workshopteams', name: 'Workshop Map', modeId: 'workshopteams' },
    ];
    expect(withoutModeVariants(maps).map((m) => m.id)).toEqual(['kings-row', 'petra', 'ow2-workshop']);
  });

  it('keeps every row of games whose maps only exist per mode (supportsAllModes)', () => {
    const maps = [
      { id: 'dust2-competitive', name: 'Dust II', modeId: 'competitive' },
      { id: 'dust2-wingman', name: 'Dust II', modeId: 'wingman' },
    ];
    expect(withoutModeVariants(maps)).toEqual(maps);
  });
});
