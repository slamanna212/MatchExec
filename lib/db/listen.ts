/**
 * A dedicated LISTEN connection (outside the pool: a pooled client cannot stay subscribed). Used by the bot and the stats
 * processor to wake their queue loops the moment a job is enqueued (`notifyQueue` in src/lib/queues/worker.ts), so their
 * polling can fall back to a slow safety interval while the listener is connected.
 *
 * The connection reconnects with backoff (1 s doubling to 30 s). After every (re)connect `onNotify('*')` fires once so the
 * caller polls for anything enqueued while it was not listening.
 */
import { Client } from 'pg';
import { resolveDatabaseUrl } from './index';

export interface Listener {
  /** True while the LISTEN connection is up; callers poll fast while it is not. */
  isListening(): boolean;
  stop(): Promise<void>;
}

export interface ListenOptions {
  connectionString?: string;
  log?: (message: string, error?: unknown) => void;
  /** Reconnect backoff bounds (tests shorten them). */
  minBackoffMs?: number;
  maxBackoffMs?: number;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

/** Never listening: callers keep polling at their fast interval. */
const INERT: Listener = { isListening: () => false, stop: async () => undefined };

export function startListener(channel: string, onNotify: (payload: string) => void, options: ListenOptions = {}): Listener {
  if (!IDENT.test(channel)) throw new Error(`Invalid LISTEN channel name: ${channel}`);
  const log = options.log ?? (() => undefined);
  let connectionString: string;
  try {
    connectionString = options.connectionString ?? resolveDatabaseUrl();
  } catch (error) {
    log(`listener on ${channel} not started (no database URL); polling only`, error);
    return INERT;
  }
  const minBackoff = options.minBackoffMs ?? 1000;
  const maxBackoff = options.maxBackoffMs ?? 30_000;
  let backoff = minBackoff;
  let client: Client | null = null;
  let listening = false;
  let stopped = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const scheduleReconnect = () => {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; void connect(); }, backoff);
    retryTimer.unref?.();
    backoff = Math.min(backoff * 2, maxBackoff);
  };

  const drop = (c: Client, reason: string, error?: unknown) => {
    if (client !== c) return; // an older connection
    client = null;
    if (listening) log(`listener on ${channel} lost (${reason}); polling until it reconnects`, error);
    listening = false;
    c.removeAllListeners();
    c.on('error', () => undefined); // late errors on a dead client must not crash the process
    void c.end().catch(() => undefined);
    scheduleReconnect();
  };

  const connect = async (): Promise<void> => {
    if (stopped) return;
    const c = new Client({ connectionString });
    client = c;
    c.on('error', (error) => drop(c, 'error', error));
    c.on('end', () => drop(c, 'connection closed'));
    c.on('notification', (msg) => {
      if (msg.channel === channel) onNotify(msg.payload ?? '');
    });
    try {
      await c.connect();
      await c.query(`LISTEN ${channel}`);
      if (stopped || client !== c) { await c.end().catch(() => undefined); return; }
      listening = true;
      backoff = minBackoff;
      onNotify('*');
    } catch (error) {
      log(`listener on ${channel} could not connect`, error);
      drop(c, 'connect failed', error);
    }
  };

  void connect();

  return {
    isListening: () => listening,
    async stop() {
      stopped = true;
      listening = false;
      if (retryTimer) clearTimeout(retryTimer);
      const c = client;
      client = null;
      if (c) {
        c.removeAllListeners();
        c.on('error', () => undefined);
        await c.end().catch(() => undefined);
      }
    },
  };
}
