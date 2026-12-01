/**
 * Schema migration + seeding entrypoint ("migrate" service) and the startup gate for every other service.
 *
 *   runMigrations()    : take a Postgres advisory lock, (pre-upgrade dump hook), apply Drizzle migrations, seed.
 *   waitForSchema()    : non-migrate services poll until the migrations table holds the latest migration.
 *
 * CLI: `pnpm db:migrate` (tsx lib/db/migrate-cli.ts); the production bundle is dist/migrate.js (same entrypoint).
 */
import path from 'node:path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate as migrateNodePg } from 'drizzle-orm/node-postgres/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import type { Pool } from 'pg';
import { createBackup, pruneNewest, PgToolError } from '../backup';
import { getPool, resolveDatabaseUrl, schema, type Db } from './index';
import { seedDatabase, type SeedOptions } from './seed';
import { setSystemStatus } from './system-status';

const log = (...a: unknown[]) => { if (!process.env.VITEST) console.log('[migrate]', ...a); };

/** Constant key for pg_advisory_lock so two migrators (k8s Job + stray pod) can never run concurrently. */
export const MIGRATION_ADVISORY_LOCK_ID = 7_310_150_001;
export const MIGRATIONS_TABLE = '__drizzle_migrations';
export const MIGRATIONS_SCHEMA = 'public';

export function resolveMigrationsFolder(): string {
  return process.env.MATCHEXEC_MIGRATIONS_DIR ?? path.join(process.cwd(), 'drizzle');
}

/**
 * Extension points: `preUpgradeDump` (Stage 6, implemented here) and `importLegacySqlite` (Stage 5; a no-op until the migrate
 * entrypoint or the import CLI installs the real importer).
 */
export const migrationHooks = {
  /**
   * Pre-upgrade safety dump (plan 6.2): `pg_dump` into `$MATCHEXEC_BACKUP_DIR/pre-upgrade/` before pending migrations are
   * applied to a database that already has data. Called only when migrations were applied before AND some are pending.
   *
   * A failing dump aborts the upgrade (nothing has been changed yet; fix the cause or set MATCHEXEC_SKIP_PREUPGRADE_DUMP=true).
   * The one exception is a missing pg_dump binary in development, where the client tools are often not installed.
   */
  async preUpgradeDump(ctx: { pool: Pool; pendingMigrations: number }): Promise<void> {
    if (process.env.MATCHEXEC_SKIP_PREUPGRADE_DUMP === 'true') {
      log('pre-upgrade dump skipped (MATCHEXEC_SKIP_PREUPGRADE_DUMP=true)');
      return;
    }
    try {
      const backup = await createBackup('pre-upgrade', { databaseUrl: resolveDatabaseUrl() });
      pruneNewest('pre-upgrade');
      log(`pre-upgrade backup written: ${backup.path} (${backup.size} bytes)`);
    } catch (e) {
      if (e instanceof PgToolError && e.reason === 'missing-binary' && process.env.NODE_ENV === 'development') {
        log(`WARNING: pre-upgrade dump skipped in development: ${e.message}`);
        return;
      }
      throw new Error(`Could not take the pre-upgrade backup, so ${ctx.pendingMigrations} pending migration(s) were NOT applied: ${(e as Error).message} (set MATCHEXEC_SKIP_PREUPGRADE_DUMP=true to upgrade without a backup)`, { cause: e });
    }
  },
  /**
   * Imports a legacy SQLite database (DATABASE_PATH / app_data/data/matchexec.db) into the fresh schema, inside one
   * transaction, updating system_status phase 'importing'. Returns true when an import ran. Called after migrations are
   * applied and before seeding. The real implementation (lib/import-sqlite) is installed by migrate-cli.ts and the import
   * CLI so that bundles which only wait for the schema (web) do not carry it; this default is a no-op.
   */
  async importLegacySqlite(_ctx: { db: Db; pool: Pool }): Promise<boolean> {
    return false;
  },
};

interface LatestMigration {
  hash: string;
  folderMillis: number;
  count: number;
}

/** Reads drizzle/meta/_journal.json (via drizzle's own reader) and returns the newest migration. */
export function getExpectedLatestMigration(migrationsFolder = resolveMigrationsFolder()): LatestMigration {
  const files = readMigrationFiles({ migrationsFolder });
  if (files.length === 0) throw new Error(`No migrations found in ${migrationsFolder}`);
  const last = files[files.length - 1];
  return { hash: last.hash, folderMillis: last.folderMillis, count: files.length };
}

async function appliedMigrationCount(pool: Pool): Promise<number> {
  const exists = await pool.query(`SELECT to_regclass('"${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"') AS t`);
  if (!exists.rows[0]?.t) return 0;
  const r = await pool.query(`SELECT count(*)::int AS n FROM "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}"`);
  return r.rows[0].n as number;
}

export interface RunMigrationsOptions {
  /** Defaults to the shared pool from lib/db/index.ts. */
  pool?: Pool;
  migrationsFolder?: string;
  seed?: boolean;
  seedOptions?: SeedOptions;
  /** Backup restore: the pre-restore dump already exists, so don't dump the just-restored data again. */
  skipPreUpgradeDump?: boolean;
  /** Backup restore: never import a legacy SQLite file found on disk. */
  skipLegacyImport?: boolean;
}

/**
 * Apply pending Drizzle migrations to Postgres and seed reference data, under an advisory lock.
 * (Tests use PGlite and call `applyMigrationsPglite` + `seedDatabase` directly; there is no lock contention there.)
 */
export async function runMigrations(options: RunMigrationsOptions = {}): Promise<void> {
  const pool = options.pool ?? getPool();
  const migrationsFolder = options.migrationsFolder ?? resolveMigrationsFolder();
  const expected = getExpectedLatestMigration(migrationsFolder);

  // One dedicated connection holds the session-level advisory lock for the whole run.
  const lockClient = await pool.connect();
  try {
    log('waiting for migration lock...');
    await lockClient.query('SELECT pg_advisory_lock($1)', [MIGRATION_ADVISORY_LOCK_ID]);
    try {
      const applied = await appliedMigrationCount(pool);
      const pending = expected.count - applied;
      if (applied > 0 && pending > 0 && !options.skipPreUpgradeDump) {
        log(`${pending} pending migration(s) on an existing database`);
        await migrationHooks.preUpgradeDump({ pool, pendingMigrations: pending });
      }

      const db = drizzle(pool, { schema });
      log(applied === 0 ? 'applying baseline schema...' : `applying ${Math.max(pending, 0)} pending migration(s)...`);
      await migrateNodePg(db, { migrationsFolder, migrationsTable: MIGRATIONS_TABLE, migrationsSchema: MIGRATIONS_SCHEMA });

      await ensureStatStatements(pool);
      await setSystemStatus({ phase: 'migrating', message: 'Schema up to date', progress: 40 }, db as unknown as Db);
      if (!options.skipLegacyImport) await migrationHooks.importLegacySqlite({ db: db as unknown as Db, pool });

      if (options.seed !== false) {
        await setSystemStatus({ phase: 'seeding', message: 'Seeding game data...', progress: 70 }, db as unknown as Db);
        const n = await seedDatabase(db as unknown as Db, options.seedOptions);
        log(`seeded ${n} game(s)`);
      }
      await setSystemStatus({ phase: 'ready', message: 'Database ready', progress: 100 }, db as unknown as Db);
      log('done');
    } finally {
      await lockClient.query('SELECT pg_advisory_unlock($1)', [MIGRATION_ADVISORY_LOCK_ID]).catch(() => undefined);
    }
  } finally {
    lockClient.release();
  }
}

/**
 * When the server preloads pg_stat_statements (the embedded image and the dev compose do), make its view queryable as
 * `monitoring.pg_stat_statements`. It lives in its own schema so backups (`pg_dump --schema=public`) and the restore's
 * schema swap never touch it. Best effort: an external database without the library, or a role that may not create
 * extensions, simply goes without.
 */
export async function ensureStatStatements(pool: Pool): Promise<boolean> {
  try {
    const preload = await pool.query<{ v: string }>(`SELECT current_setting('shared_preload_libraries') AS v`);
    if (!/\bpg_stat_statements\b/.test(preload.rows[0]?.v ?? '')) return false;
    await pool.query('CREATE SCHEMA IF NOT EXISTS monitoring');
    await pool.query('CREATE EXTENSION IF NOT EXISTS pg_stat_statements WITH SCHEMA monitoring');
    return true;
  } catch (error) {
    log(`pg_stat_statements not enabled: ${(error as Error).message}`);
    return false;
  }
}

/** Apply migrations to a PGlite-backed Drizzle instance (tests). Kept dynamic so prod bundles don't need pglite. */
export async function applyMigrationsPglite(db: unknown, migrationsFolder = resolveMigrationsFolder()): Promise<void> {
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  await migrate(db as Parameters<typeof migrate>[0], { migrationsFolder, migrationsTable: MIGRATIONS_TABLE, migrationsSchema: MIGRATIONS_SCHEMA });
}

export interface WaitForSchemaOptions {
  pool?: Pool;
  migrationsFolder?: string;
  /** Give up after this many ms (default MATCHEXEC_SCHEMA_WAIT_MS or 5 minutes). */
  timeoutMs?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
}

/** Latest-applied check shared by waitForSchema and tests. */
export async function isSchemaCurrent(pool: Pool, migrationsFolder = resolveMigrationsFolder()): Promise<boolean> {
  const expected = getExpectedLatestMigration(migrationsFolder);
  try {
    const r = await pool.query(`SELECT hash FROM "${MIGRATIONS_SCHEMA}"."${MIGRATIONS_TABLE}" ORDER BY created_at DESC LIMIT 1`);
    return r.rows[0]?.hash === expected.hash;
  } catch {
    return false; // relation does not exist yet (or the server is still starting)
  }
}

/**
 * For non-migrate services (and any process when MATCHEXEC_RUN_MIGRATIONS=false): poll with exponential backoff until the
 * migrations table reports the newest migration in drizzle/meta/_journal.json, then return.
 */
export async function waitForSchema(options: WaitForSchemaOptions = {}): Promise<void> {
  const pool = options.pool ?? getPool();
  const folder = options.migrationsFolder ?? resolveMigrationsFolder();
  const timeoutMs = options.timeoutMs ?? Number.parseInt(process.env.MATCHEXEC_SCHEMA_WAIT_MS ?? '300000', 10);
  const maxDelay = options.maxDelayMs ?? 5000;
  let delay = options.initialDelayMs ?? 250;
  const started = Date.now();
  for (;;) {
    if (await isSchemaCurrent(pool, folder)) return;
    if (Date.now() - started > timeoutMs) {
      throw new Error(`Database schema not up to date after ${timeoutMs}ms (waiting for migration ${getExpectedLatestMigration(folder).hash.slice(0, 12)}...)`);
    }
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(Math.round(delay * 1.5), maxDelay);
  }
}
