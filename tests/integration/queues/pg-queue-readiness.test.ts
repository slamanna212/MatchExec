// @vitest-environment node
/** Queue readiness: the one-statement probe (readyQueues), per-queue readiness conditions, and LISTEN/NOTIFY wake-ups. */
import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { isRealPostgres, setupPgTestFile } from '../../utils/pg-test-db';
import { seedQueueFixtures } from '../../utils/pg-queue-fixtures';
import { db } from '../../../lib/db';
import { startListener } from '../../../lib/db/listen';
import { discordMatchWinnerQueue, discordReminderQueue, matchGames } from '../../../lib/db/schema';
import {
  claimJobs, enqueueAnnouncement, enqueueDeletion, enqueueMatchReminder, enqueueMatchWinner, failJob, QUEUE_NOTIFY_CHANNEL,
  QueueWakeup, readyQueues, requeueJob,
} from '../../../src/lib/discord-queues';

setupPgTestFile();
beforeEach(async () => { await seedQueueFixtures(); });

const winner = (matchId: string, w = 'team1') => enqueueMatchWinner(db, {
  matchId, matchName: 'M', gameId: 'overwatch2', winner: w, winningTeamName: 'A', winningPlayers: [], team1Score: 2, team2Score: 0, totalMaps: 2,
});

describe('readyQueues', () => {
  it('reports only the queues with a claimable row, in one statement', async () => {
    expect(await readyQueues(db, ['announcement', 'deletion', 'reminder'])).toEqual(new Set());
    await enqueueDeletion(db, 'm1');
    await enqueueAnnouncement(db, { matchId: 'm1', type: 'timed', scheduledFor: new Date(Date.now() + 3600_000) }); // not due
    await enqueueMatchReminder(db, { matchId: 'm1', minutesBefore: 10, reminderTime: new Date(Date.now() + 3600_000) }); // not due
    expect(await readyQueues(db, ['announcement', 'deletion', 'reminder'])).toEqual(new Set(['deletion']));
    expect(await readyQueues(db, [])).toEqual(new Set());
  });

  it('follows the claim contract: claimed rows and rows in backoff are not ready, a due reminder is', async () => {
    await enqueueDeletion(db, 'm1');
    const [row] = await claimJobs(db, 'deletion');
    expect(await readyQueues(db, ['deletion'])).toEqual(new Set()); // processing
    await failJob(db, 'deletion', row!.id, 'boom');
    expect(await readyQueues(db, ['deletion'])).toEqual(new Set()); // pending, but next_attempt_at in the future
    await requeueJob(db, 'deletion', row!.id);
    expect(await readyQueues(db, ['deletion'])).toEqual(new Set(['deletion']));

    await enqueueMatchReminder(db, { matchId: 'm2', minutesBefore: 10, reminderTime: new Date(Date.now() + 3600_000) });
    expect(await claimJobs(db, 'reminder')).toHaveLength(0); // the readiness condition applies to claims too
    await db.update(discordReminderQueue).set({ reminder_time: new Date(Date.now() - 1000) }).where(eq(discordReminderQueue.match_id, 'm2'));
    expect(await readyQueues(db, ['reminder'])).toEqual(new Set(['reminder']));
    expect(await claimJobs(db, 'reminder')).toHaveLength(1);
  });
});

describe('match winner gate (readiness condition)', () => {
  it('waits until every map of the match is notified; matches without maps go at once', async () => {
    const gated = await winner('m'); // match "m" has one un-notified match game (fixtures)
    const free = await winner('m1'); // no match games
    expect((await claimJobs(db, 'matchWinner')).map((r) => r.id)).toEqual([free]);
    expect((await db.select().from(discordMatchWinnerQueue).where(eq(discordMatchWinnerQueue.id, gated)))[0]).toMatchObject({ status: 'pending', attempts: 0 });

    await db.update(matchGames).set({ discord_notified: true }).where(eq(matchGames.match_id, 'm'));
    expect((await claimJobs(db, 'matchWinner')).map((r) => r.id)).toEqual([gated]);
  });

  it('ignores round 0 games, bypasses tournament winners, and gives up waiting after 30 minutes', async () => {
    await db.update(matchGames).set({ round: 0 }).where(eq(matchGames.match_id, 'm'));
    const round0 = await winner('m');
    expect((await claimJobs(db, 'matchWinner')).map((r) => r.id)).toEqual([round0]);

    await db.update(matchGames).set({ round: 1 }).where(eq(matchGames.match_id, 'm'));
    const tournament = await winner('m', 'tournament');
    expect((await claimJobs(db, 'matchWinner')).map((r) => r.id)).toEqual([tournament]);

    const stale = await winner('m');
    expect(await claimJobs(db, 'matchWinner')).toHaveLength(0);
    await db.update(discordMatchWinnerQueue).set({ created_at: sql`now() - interval '31 minutes'` }).where(eq(discordMatchWinnerQueue.id, stale));
    expect((await claimJobs(db, 'matchWinner')).map((r) => r.id)).toEqual([stale]);
  });
});

describe('notifyQueue', () => {
  it('enqueue inside a transaction (with its notify) commits and rolls back normally', async () => {
    await db.transaction(async (tx) => { await enqueueDeletion(tx, 'm1'); });
    await expect(db.transaction(async (tx) => { await enqueueDeletion(tx, 'm2'); throw new Error('rollback'); })).rejects.toThrow('rollback');
    expect((await claimJobs(db, 'deletion', { limit: 10 })).map((r) => r.match_id)).toEqual(['m1']);
  });

  it.skipIf(!isRealPostgres())('a LISTEN connection is woken on commit only', async () => {
    const res = await db.execute(sql`SELECT current_database() AS name`);
    const name = (res as unknown as { rows: Array<{ name: string }> }).rows[0].name;
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = `/${name}`;

    const got: string[] = [];
    const listener = startListener(QUEUE_NOTIFY_CHANNEL, (q) => got.push(q), { connectionString: url.toString() });
    try {
      await expect.poll(() => listener.isListening(), { timeout: 10_000 }).toBe(true);
      expect(got).toEqual(['*']); // catch-up wake after connecting

      await expect(db.transaction(async (tx) => { await enqueueDeletion(tx, 'm2'); throw new Error('rollback'); })).rejects.toThrow();
      await db.transaction(async (tx) => { await enqueueDeletion(tx, 'm1'); await enqueueDeletion(tx, 'm9'); });
      await expect.poll(() => got.length, { timeout: 5000 }).toBe(2);
      expect(got).toEqual(['*', 'deletion']); // rolled-back insert never notified; duplicates in one tx are folded
    } finally {
      await listener.stop();
    }
    expect(listener.isListening()).toBe(false);
  });
});

describe('QueueWakeup', () => {
  it('polls on wake-ups, on the slow interval, and on every tick while not listening', () => {
    let listening = true;
    const w = new QueueWakeup(10_000, () => listening);
    expect(w.take(1000)).toBe(true); // first tick
    expect(w.take(2000)).toBe(false);
    w.wake();
    expect(w.take(3000)).toBe(true);
    expect(w.take(4000)).toBe(false);
    expect(w.take(13_000)).toBe(true); // slow interval
    w.wake();
    expect(w.take(13_500)).toBe(true);
    w.retry(); // that poll was skipped
    expect(w.take(14_000)).toBe(true);
    listening = false;
    expect(w.take(14_100)).toBe(true);
    expect(w.take(14_200)).toBe(true);
  });

  it('a listener without a database URL is inert (callers keep polling)', async () => {
    const prev = { url: process.env.DATABASE_URL, env: process.env.NODE_ENV };
    delete process.env.DATABASE_URL;
    process.env.NODE_ENV = 'test';
    try {
      const listener = startListener(QUEUE_NOTIFY_CHANNEL, () => undefined);
      expect(listener.isListening()).toBe(false);
      await listener.stop();
      expect(() => startListener('bad-name!', () => undefined)).toThrow(/Invalid LISTEN channel/);
    } finally {
      if (prev.url === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = prev.url;
      process.env.NODE_ENV = prev.env;
    }
  });
});
