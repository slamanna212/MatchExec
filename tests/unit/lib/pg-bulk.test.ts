// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { asc, eq, inArray } from 'drizzle-orm';
import { setupPgTestFile, getPgTestDb } from '../../utils/pg-test-db';
import { createGame, createGameMode, createMatch } from '../../utils/pg-fixtures';
import { matchParticipants } from '../../../lib/db/schema';
import { caseOf, lastWins } from '../../../src/lib/utils/bulk';
import { saveSetup } from '../../../src/lib/matches';

setupPgTestFile();
const pg = () => getPgTestDb();

beforeEach(async () => {
  const game = await createGame();
  const mode = await createGameMode(game.id);
  await createMatch(game.id, mode.id, { id: 'm1', status: 'gather' });
  await pg().insert(matchParticipants).values(['a', 'b', 'c'].map((u) => ({ id: `p_${u}`, match_id: 'm1', user_id: u, username: u })));
});

const participants = () => pg().select().from(matchParticipants).where(eq(matchParticipants.match_id, 'm1')).orderBy(asc(matchParticipants.id));

describe('caseOf / lastWins', () => {
  it('writes a different typed value per row (integers, booleans, NULL) in one UPDATE and leaves other rows alone', async () => {
    await pg().update(matchParticipants).set({
      grid_position: caseOf(matchParticipants.id, [['p_a', 2], ['p_b', null]], 'integer'),
      receives_map_codes: caseOf(matchParticipants.id, [['p_a', true], ['p_b', false]], 'boolean'),
    }).where(inArray(matchParticipants.id, ['p_a', 'p_b']));
    const rows = await participants();
    expect(rows.map((r) => [r.id, r.grid_position, r.receives_map_codes])).toEqual([
      ['p_a', 2, true], ['p_b', null, false], ['p_c', null, false],
    ]);
  });

  it('rejects an empty pair list and a malformed type', () => {
    expect(() => caseOf(matchParticipants.id, [], 'text')).toThrow(/no rows/);
    expect(() => caseOf(matchParticipants.id, [['x', 1]], 'int; DROP TABLE x')).toThrow(/invalid SQL type/);
  });

  it('lastWins keeps the last value per key in first-seen order', () => {
    expect(lastWins([['a', 1], ['b', 2], ['a', 3]])).toEqual([['a', 3], ['b', 2]]);
  });
});

describe('saveSetup (bulk writes)', () => {
  it('numbers the grid from the order (a repeated id ends on its last slot), clears the rest, and sets qualifying times', async () => {
    await pg().update(matchParticipants).set({ grid_position: 9 }).where(eq(matchParticipants.id, 'p_c'));
    await saveSetup(pg(), 'm1', { gridOrder: ['p_b', 'p_a', 'p_b'], qualifyingTimes: { p_a: 61234.6, p_b: null } });
    const rows = await participants();
    expect(rows.map((r) => [r.id, r.grid_position, r.qualifying_time_ms])).toEqual([
      ['p_a', 2, 61235], ['p_b', 3, null], ['p_c', null, null],
    ]);
  });

  it('ignores ids from another match', async () => {
    await saveSetup(pg(), 'm1', { gridOrder: ['nope', 'p_a'] });
    expect((await participants()).find((r) => r.id === 'p_a')?.grid_position).toBe(2);
  });
});
