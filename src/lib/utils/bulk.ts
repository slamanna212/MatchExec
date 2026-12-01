/** Helpers for writing many rows in one statement instead of one statement per row. */
import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

const SQL_TYPE = /^[a-z][a-z0-9 _]*(\[\])?$/;

/**
 * `CASE <key> WHEN k1 THEN v1 ... END`: a different value per row in ONE bulk UPDATE:
 *
 *   ex.update(t).set({ col: caseOf(t.id, [[id1, v1], [id2, v2]], 'integer') }).where(inArray(t.id, [id1, id2]))
 *
 * `type` casts every value (bound parameters are untyped, so an integer column would otherwise get `text`). Keys must be
 * unique; use `lastWins` to collapse repeated keys the way sequential per-row updates would have.
 */
export function caseOf(key: AnyPgColumn, pairs: ReadonlyArray<readonly [string, unknown]>, type: string): SQL {
  if (!SQL_TYPE.test(type)) throw new Error(`caseOf: invalid SQL type "${type}"`);
  if (pairs.length === 0) throw new Error('caseOf: no rows');
  const cast = sql.raw(type);
  const whens = pairs.map(([k, v]) => sql`WHEN ${k} THEN ${v}::${cast}`);
  return sql`(CASE ${key} ${sql.join(whens, sql` `)} END)`;
}

/** Collapse repeated keys keeping the LAST value (what a loop of single-row updates ends with), in first-seen key order. */
export function lastWins<V>(pairs: Iterable<readonly [string, V]>): Array<[string, V]> {
  const m = new Map<string, V>();
  for (const [k, v] of pairs) m.set(k, v);
  return [...m.entries()];
}
