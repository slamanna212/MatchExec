/**
 * Decides when a queue loop polls the database. The loop's timer keeps firing at its fast interval, but a tick only
 * touches the database when:
 *   - a notification for one of its queues arrived (`wake()`), or
 *   - the LISTEN connection is down (then every fast tick polls, as before), or
 *   - `slowMs` passed since the last poll (safety net for delayed rows: reminders, backoff retries, scheduled posts).
 */
export class QueueWakeup {
  private dirty = true;
  private lastPoll = 0;

  constructor(
    private readonly slowMs: number,
    private readonly isListening: () => boolean,
  ) {}

  /** A job for this loop was enqueued (or the listener reconnected). */
  wake(): void {
    this.dirty = true;
  }

  /** True when this tick should poll; consumes the pending wake-up. */
  take(now = Date.now()): boolean {
    if (this.dirty || !this.isListening() || now - this.lastPoll >= this.slowMs) {
      this.dirty = false;
      this.lastPoll = now;
      return true;
    }
    return false;
  }

  /** The poll that `take()` allowed did not run (previous tick still busy): keep the wake-up for the next tick. */
  retry(): void {
    this.dirty = true;
  }
}
