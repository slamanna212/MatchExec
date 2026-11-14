/**
 * Building blocks for cheap "has anything changed?" fingerprints, used as ETags for polled endpoints and as cache keys
 * (series standings). A stamp is `count.max(xmin)` of a row set: `xmin` is the id of the transaction that wrote a row
 * version, so it moves on every INSERT and UPDATE (also for tables without an `updated_at`), and the count catches DELETEs.
 */
import { sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';

/** `count.maxXmin` of the rows of `table` matching `where` (whole table when omitted). */
export function stamp(table: PgTable, where?: SQL): SQL {
  const filter = where ? sql` WHERE ${where}` : sql``;
  return sql`(SELECT count(*)::text || '.' || coalesce(max(${table}.xmin::text::bigint), 0)::text FROM ${table}${filter})`;
}

/** Join stamps into one text expression (`a|b|c`). */
export function joinStamps(parts: SQL[]): SQL {
  return sql.join(parts, sql` || '|' || `);
}
