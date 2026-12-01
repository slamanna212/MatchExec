// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  activeJobCount, beginJob, getLocalState, isPaused, resetLocalMaintenance, setLocalState, startWorkerControl, trackJob, waitForQuiesce,
} from '../../../lib/maintenance';
import { nonOverlapping } from '../../../src/lib/queues/worker';

afterEach(() => resetLocalMaintenance());

describe('in-process maintenance state', () => {
  it('beginJob / trackJob count work in flight; ending twice is harmless', async () => {
    const end = beginJob();
    expect(activeJobCount()).toBe(1);
    end();
    end();
    expect(activeJobCount()).toBe(0);
    await expect(trackJob(async () => { expect(activeJobCount()).toBe(1); return 7; })).resolves.toBe(7);
    await expect(trackJob(async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(activeJobCount()).toBe(0);
  });

  it('isPaused follows the local state', () => {
    expect(isPaused()).toBe(false);
    setLocalState('maintenance');
    expect(isPaused()).toBe(true);
    setLocalState('restoring');
    expect(getLocalState()).toBe('restoring');
    setLocalState('normal');
    expect(isPaused()).toBe(false);
  });
});

describe('nonOverlapping and maintenance', () => {
  it('a running tick counts as in-flight work and is released on success and on error', async () => {
    let seen = -1;
    const tick = nonOverlapping(async () => { seen = activeJobCount(); });
    expect(await tick()).toBe(true);
    expect(seen).toBe(1);
    expect(activeJobCount()).toBe(0);
    const failing = nonOverlapping(async () => { throw new Error('boom'); }, () => undefined);
    expect(await failing()).toBe(true);
    expect(activeJobCount()).toBe(0);
  });

  it('is skipped (returns false, task not run) while paused, and runs again afterwards', async () => {
    let runs = 0;
    const tick = nonOverlapping(async () => { runs++; });
    setLocalState('maintenance');
    expect(await tick()).toBe(false);
    setLocalState('restoring');
    expect(await tick()).toBe(false);
    expect(runs).toBe(0);
    setLocalState('normal');
    expect(await tick()).toBe(true);
    expect(runs).toBe(1);
  });

  it('still refuses to overlap itself', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const tick = nonOverlapping(() => gate);
    const first = tick();
    expect(await tick()).toBe(false);
    release();
    expect(await first).toBe(true);
  });
});

describe('waitForQuiesce', () => {
  const startedAt = new Date('2026-11-02T10:00:00Z');
  const poolWith = (rows: () => unknown[]): Pool => ({ query: async () => ({ rows: rows() }) }) as unknown as Pool;
  const worker = (id: string, ack: boolean, at: string) => ({ worker_id: id, service: id.split(':')[0], pid: 1, paused_ack: ack, heartbeat_at: new Date(at) });

  it('succeeds once every fresh worker has acknowledged after maintenance started (and with no workers at all)', async () => {
    expect(await waitForQuiesce(poolWith(() => []), { startedAt, timeoutMs: 100, pollMs: 10 })).toEqual({ ok: true, workers: 0 });
    const ok = poolWith(() => [worker('bot:h:1', true, '2026-11-02T10:00:01Z'), worker('web:h:2', true, '2026-11-02T10:00:02Z')]);
    expect(await waitForQuiesce(ok, { startedAt, timeoutMs: 100, pollMs: 10 })).toEqual({ ok: true, workers: 2 });
  });

  it('an ack from before maintenance started does not count; the culprits are named on timeout', async () => {
    const stale = poolWith(() => [worker('bot:h:1', true, '2026-11-02T09:59:59Z'), worker('web:h:2', true, '2026-11-02T10:00:02Z'), worker('scheduler:h:3', false, '2026-11-02T10:00:02Z')]);
    const res = await waitForQuiesce(stale, { startedAt, timeoutMs: 60, pollMs: 10 });
    expect(res).toEqual({ ok: false, pending: ['bot (bot:h:1)', 'scheduler (scheduler:h:3)'] });
  });

  it('waits for a worker that acknowledges later', async () => {
    let calls = 0;
    const pool = poolWith(() => (++calls < 4 ? [worker('bot:h:1', false, '2026-11-02T10:00:05Z')] : [worker('bot:h:1', true, '2026-11-02T10:00:06Z')]));
    expect(await waitForQuiesce(pool, { startedAt, timeoutMs: 2000, pollMs: 10 })).toEqual({ ok: true, workers: 1 });
    expect(calls).toBeGreaterThanOrEqual(4);
  });
});

describe('startWorkerControl heartbeat throttling', () => {
  /** Fake pool: answers the maintenance SELECT with `state`, counts the heartbeat upserts and their ack values. */
  function fakePool(initial: 'normal' | 'maintenance') {
    const st = { state: initial as string, writes: [] as boolean[] };
    const pool = {
      query: vi.fn(async (text: string, params?: unknown[]) => {
        if (text.startsWith('SELECT state')) return { rows: [{ state: st.state, reason: null, started_at: null }] };
        if (text.startsWith('INSERT INTO control.workers')) st.writes.push(params?.[3] as boolean);
        return { rows: [] };
      }),
    } as unknown as Pool;
    return { pool, st };
  }

  afterEach(() => vi.useRealTimers());

  it('in normal operation writes the heartbeat only every heartbeatMs, but every tick during maintenance', async () => {
    vi.useFakeTimers();
    const { pool, st } = fakePool('normal');
    const control = startWorkerControl({ service: 'test', pool, intervalMs: 1000, heartbeatMs: 5000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(st.writes).toHaveLength(1); // first tick always writes
    await vi.advanceTimersByTimeAsync(3000);
    expect(st.writes).toHaveLength(1); // 3 idle ticks, no writes
    await vi.advanceTimersByTimeAsync(2000);
    expect(st.writes).toHaveLength(2); // heartbeat due again

    st.state = 'maintenance';
    await vi.advanceTimersByTimeAsync(3000);
    expect(st.writes.length).toBeGreaterThanOrEqual(5); // every tick writes, ack = true (nothing in flight)
    expect(st.writes.at(-1)).toBe(true);

    st.state = 'normal';
    await vi.advanceTimersByTimeAsync(1000);
    expect(st.writes.at(-1)).toBe(false); // ack change is written at once
    await control.stop();
  });

  it('an explicit tick() always writes', async () => {
    const { pool, st } = fakePool('normal');
    const control = startWorkerControl({ service: 'test', pool, intervalMs: 60_000, heartbeatMs: 60_000 });
    await control.tick();
    await control.tick();
    expect(st.writes.length).toBeGreaterThanOrEqual(2);
    await control.stop();
  });
});
