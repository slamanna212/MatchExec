// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { ensureStatStatements } from '../../../lib/db/migrate';

function fakePool(preload: string, failOn?: RegExp) {
  const queries: string[] = [];
  const pool = {
    query: vi.fn(async (text: string) => {
      queries.push(text);
      if (failOn?.test(text)) throw new Error('permission denied to create extension');
      if (text.includes('shared_preload_libraries')) return { rows: [{ v: preload }] };
      return { rows: [] };
    }),
  } as unknown as Pool;
  return { pool, queries };
}

describe('ensureStatStatements', () => {
  it('does nothing when the server does not preload pg_stat_statements', async () => {
    const { pool, queries } = fakePool('');
    expect(await ensureStatStatements(pool)).toBe(false);
    expect(queries).toHaveLength(1);
  });

  it('creates the extension in the monitoring schema (kept out of public, so out of backups) when preloaded', async () => {
    const { pool, queries } = fakePool('auto_explain, pg_stat_statements');
    expect(await ensureStatStatements(pool)).toBe(true);
    expect(queries.slice(1)).toEqual([
      'CREATE SCHEMA IF NOT EXISTS monitoring',
      'CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA monitoring',
    ]);
  });

  it('is best effort: a role that may not create extensions just goes without', async () => {
    const { pool } = fakePool('pg_stat_statements', /CREATE EXTENSION/);
    expect(await ensureStatStatements(pool)).toBe(false);
  });
});
