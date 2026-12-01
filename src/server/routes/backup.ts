/**
 * Backup and restore API (plan Stage 6), mounted under `/api/settings`:
 *
 *   POST   /backup                              manual backup: pg_dump streamed to the response, optional password -> MEXECBAK
 *   GET    /backup/config                       automatic-backup settings + last run + environment info
 *   PUT    /backup/config                       update them
 *   POST   /backup/run                          "Back up now" (an automatic-type backup, pruned like the scheduled ones)
 *   GET    /backup/list                         stored backups (auto, pre-upgrade, pre-restore)
 *   GET    /backup/files/:kind/:filename        download a stored backup
 *   DELETE /backup/files/:kind/:filename        delete one
 *   POST   /backup/files/:kind/:filename/restore  restore from a stored backup
 *   POST   /restore                             restore from an uploaded file (multipart: file, password?)
 *   GET    /restore/status                      maintenance state + live workers (for the UI)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Hono, type Context } from 'hono';
import { logger } from '@/lib/logger';
import { decryptBackup, encryptBackup, isEncryptedBackup } from '@lib/backup-crypto';
import {
  dumpDatabase, detectBackupFileFormat, detectBackupFormat, deleteBackup, listBackups, pgToolsAvailable,
  PgToolError, resolveBackupDir, resolveBackupFile,
} from '@lib/backup';
import { getMaintenance, listFreshWorkers } from '@lib/maintenance';
import { getPool } from '@lib/db';
import { restoreBackup, type RestoreFormat } from '@lib/restore';
import { runAutoBackup } from '@/lib/backup-service';
import { getBackupSettings, updateBackupSettings } from '@/lib/backup-settings';
import { DomainError, HttpError, readJsonObject, readOptionalJsonObject } from '../http';
import { checkRateLimit, clientKey, refundRateLimit } from '../middleware/rate-limit';
import { releaseInflight } from '../middleware/maintenance';

/** Upload limit for a restore: 100 MB (MATCHEXEC_RESTORE_MAX_MB overrides, mainly for tests). */
const maxRestoreBytes = (): number => (Number.parseInt(process.env.MATCHEXEC_RESTORE_MAX_MB ?? '', 10) || 100) * 1024 * 1024;
const TEN_MINUTES = 10 * 60 * 1000;

function fileStream(file: string, onClose: () => void): ReadableStream {
  const stream = fs.createReadStream(file);
  stream.on('close', onClose);
  return Readable.toWeb(stream) as unknown as ReadableStream;
}

function attachment(filename: string, size: number): Record<string, string> {
  return {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': String(size),
  };
}

/** Domain errors (RestoreError, InvalidBackupNameError, ...) keep their status; pg_dump/pg_restore failures say what broke. */
function toHttpError(error: unknown, fallback: string): DomainError {
  if (error instanceof DomainError) return error;
  if (error instanceof PgToolError) return new HttpError(500, `${fallback}: ${error.message}`);
  return new HttpError(500, fallback);
}

async function restoreFromFile(c: Context, file: string, format: RestoreFormat) {
  const result = await restoreBackup({
    file,
    format,
    log: (m) => logger.info(`[restore] ${m}`),
    beforeQuiesce: () => releaseInflight(c),
  });
  logger.info(`Database restored from a ${format === 'pgdump' ? 'PostgreSQL' : 'SQLite'} backup in ${result.durationMs} ms (previous data: ${result.preRestoreBackup})`);
  return c.json({ success: true, format: result.format, preRestoreBackup: result.preRestoreBackup, durationMs: result.durationMs });
}

// ─── /api/settings/backup ───────────────────────────────────────────────────

export const backupRoutes = new Hono()
  .post('/', async (c) => {
    checkRateLimit(clientKey(c, 'backup'), 10, TEN_MINUTES);
    const body = await readOptionalJsonObject<{ password: unknown }>(c);
    const password = typeof body.password === 'string' ? body.password.trim() || undefined : undefined;

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matchexec-backup-'));
    const cleanup = (): void => fs.rmSync(dir, { recursive: true, force: true });
    try {
      const date = new Date().toISOString().split('T')[0];
      const dump = await dumpDatabase(path.join(dir, 'backup.dump'));
      if (password) {
        const filename = `matchexec-backup-${date}.dump.enc`;
        const encrypted = encryptBackup(fs.readFileSync(dump.path), password);
        cleanup();
        logger.info(`Database backup created: ${filename}`);
        return new Response(new Uint8Array(encrypted), { headers: attachment(filename, encrypted.length) });
      }
      const filename = `matchexec-backup-${date}.dump`;
      logger.info(`Database backup created: ${filename}`);
      return new Response(fileStream(dump.path, cleanup), { headers: attachment(filename, dump.bytes) });
    } catch (error) {
      cleanup();
      logger.error('Backup failed:', error);
      throw toHttpError(error, 'Backup failed');
    }
  })
  .get('/config', async (c) => {
    const settings = await getBackupSettings();
    return c.json({ ...settings, backupDir: resolveBackupDir(), pgToolsAvailable: await pgToolsAvailable() });
  })
  .put('/config', async (c) => {
    const body = await readJsonObject<Record<string, any>>(c);
    // BackupSettingsError (a DomainError) renders as a 400
    await updateBackupSettings({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      schedule: typeof body.schedule === 'string' ? body.schedule : undefined,
      retention: body.retention && typeof body.retention === 'object'
        ? { daily: body.retention.daily, weekly: body.retention.weekly }
        : undefined,
    });
    return c.json({ success: true, ...(await getBackupSettings()) });
  })
  .post('/run', async (c) => {
    checkRateLimit(clientKey(c, 'backup-run'), 10, TEN_MINUTES);
    const outcome = await runAutoBackup('manual');
    if (!outcome.ok) throw new HttpError(500, `Backup failed: ${outcome.error}`);
    const { backup } = outcome;
    return c.json({ success: true, backup: { id: backup.id, kind: backup.kind, filename: backup.filename, size: backup.size, createdAt: backup.createdAt.toISOString() } });
  })
  .get('/list', (c) => {
    return c.json({
      backups: listBackups().map((b) => ({ id: b.id, kind: b.kind, filename: b.filename, size: b.size, createdAt: b.createdAt.toISOString() })),
    });
  })
  .get('/files/:kind/:filename', (c) => {
    const file = resolveBackupFile(c.req.param('kind'), c.req.param('filename')); // InvalidBackupNameError -> 400
    if (!fs.existsSync(file)) throw HttpError.notFound('Backup not found');
    return new Response(fileStream(file, () => undefined), { headers: attachment(path.basename(file), fs.statSync(file).size) });
  })
  .delete('/files/:kind/:filename', (c) => {
    if (!deleteBackup(c.req.param('kind'), c.req.param('filename'))) throw HttpError.notFound('Backup not found');
    return c.json({ success: true });
  })
  .post('/files/:kind/:filename/restore', async (c) => {
    checkRateLimit(clientKey(c, 'restore'), 5, TEN_MINUTES);
    const file = resolveBackupFile(c.req.param('kind'), c.req.param('filename'));
    if (!fs.existsSync(file)) throw HttpError.notFound('Backup not found');
    const format = detectBackupFileFormat(file);
    if (format !== 'pgdump') throw HttpError.badRequest('Invalid file — not a valid PostgreSQL backup.');
    try {
      return await restoreFromFile(c, file, 'pgdump');
    } catch (error) {
      logger.error('Restore failed:', error);
      throw toHttpError(error, 'Restore failed');
    }
  });

// ─── /api/settings/restore ──────────────────────────────────────────────────

export const restoreRoutes = new Hono()
  .get('/status', async (c) => {
    try {
      const [maintenance, workers] = await Promise.all([getMaintenance(getPool()), listFreshWorkers(getPool())]);
      return c.json({
        state: maintenance.state,
        reason: maintenance.reason,
        startedAt: maintenance.started_at?.toISOString() ?? null,
        workers: workers.map((w) => ({ service: w.service, workerId: w.worker_id, pausedAck: w.paused_ack })),
      });
    } catch {
      // During the swap the control schema is still there, but never let a status poll fail loudly.
      return c.json({ state: 'unknown', reason: null, startedAt: null, workers: [] });
    }
  })
  .post('/', async (c) => {
    const limiterKey = clientKey(c, 'restore');
    checkRateLimit(limiterKey, 5, TEN_MINUTES);
    // The limit exists to stop password guessing and repeated restores. A request refused before either (no file, wrong
    // kind of file, password forgotten) is refunded, so a few typos do not lock the page for ten minutes.
    const rejected = (message: string): never => {
      refundRateLimit(limiterKey);
      throw HttpError.badRequest(message);
    };

    const declared = Number.parseInt(c.req.header('content-length') ?? '', 10);
    if (Number.isFinite(declared) && declared > maxRestoreBytes() + 1024 * 1024) return rejected(`File too large (max ${maxRestoreBytes() / 1024 / 1024} MB)`);

    const form = await c.req.formData().catch(() => null);
    const upload = form?.get('file');
    if (!upload || typeof upload === 'string') return rejected('No file provided');
    if (upload.size > maxRestoreBytes()) return rejected(`File too large (max ${maxRestoreBytes() / 1024 / 1024} MB)`);
    const rawPassword = form?.get('password');
    const password = typeof rawPassword === 'string' ? rawPassword.trim() || undefined : undefined;

    let buffer: Buffer = Buffer.from(await upload.arrayBuffer());
    if (isEncryptedBackup(buffer)) {
      if (!password) return rejected('This backup is encrypted — please provide the password.');
      buffer = decryptBackup(buffer, password); // BackupDecryptError -> 400
    }

    const format = detectBackupFormat(buffer.subarray(0, 16));
    if (format !== 'pgdump' && format !== 'sqlite') {
      return rejected('Invalid file — not a valid MatchExec backup (expected a PostgreSQL dump or a legacy SQLite database).');
    }

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'matchexec-restore-'));
    try {
      const file = path.join(dir, format === 'pgdump' ? 'upload.dump' : 'upload.db');
      fs.writeFileSync(file, buffer);
      buffer = Buffer.alloc(0);
      return await restoreFromFile(c, file, format);
    } catch (error) {
      logger.error('Restore failed:', error);
      throw toHttpError(error, 'Restore failed');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
