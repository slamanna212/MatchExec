import { logger } from '../../src/lib/logger/server';
import { setAppSetting } from '../../src/lib/settings';
import { db as pgDb, setDefaultPoolMax } from '../../lib/db';
import { waitForSystemReady } from '../../lib/db/system-status';
import { isPaused, startWorkerControl, type WorkerControl } from '../../lib/maintenance';
import {
  claimJobs, makeWorkerId, nonOverlapping, QUEUE_HOUSEKEEPING_INTERVAL_MS, QUEUE_NOTIFY_CHANNEL, QueueWakeup, releaseJob, resetAbandonedClaims,
} from '../../src/lib/discord-queues';
import { startListener, type Listener } from '../../lib/db/listen';
import { AIExtractor } from './modules/ai-extractor';
import { StatImageGenerator } from './modules/stat-image-generator';

// Small pool unless PG_POOL_MAX says otherwise (one extraction / image job at a time); see setDefaultPoolMax in lib/db.
setDefaultPoolMax(3);
process.env.MATCHEXEC_LOG_SERVICE ??= 'stats'; // tags this process's log lines

class StatsProcessor {
  private isRunning = false;
  private aiExtractor: AIExtractor | null = null;
  private imageGenerator: StatImageGenerator | null = null;
  private intervals: ReturnType<typeof setInterval>[] = [];
  private readonly workerId = makeWorkerId('stats-processor');
  private workerControl: WorkerControl | null = null;
  private lastAbandonReset = 0;
  // New jobs arrive by NOTIFY; while the listener is connected the queues are only polled every 30 s as a safety net.
  private queueListener: Listener | null = null;
  private readonly isListening = (): boolean => this.queueListener?.isListening() ?? false;
  private readonly extractionWake = new QueueWakeup(30_000, this.isListening);
  private readonly imageWake = new QueueWakeup(30_000, this.isListening);
  // A poll never starts while the previous one is still running (AI extraction can take minutes)
  // A tick that found a job polls again on the next tick (there may be more); see QueueWakeup.
  private runExtractionTick = nonOverlapping(
    async () => { if (await this.processExtractionQueue()) this.extractionWake.wake(); },
    (error) => logger.error('Error in extraction queue poll:', error),
  );
  private runImageTick = nonOverlapping(
    async () => { if (await this.processImageQueue()) this.imageWake.wake(); },
    (error) => logger.error('Error in image queue poll:', error),
  );

  async start() {
    logger.debug('Starting MatchExec Stats Processor...');

    try {
      logger.debug('Waiting for database to be ready...');
      await waitForSystemReady();

      this.isRunning = true;

      // Backup restore coordination (plan 6.4): heartbeat into control.workers; ticks pause themselves (nonOverlapping)
      this.workerControl = startWorkerControl({
        service: 'stats',
        log: (message, error) => logger.debug(`[worker-control] ${message}`, error),
      });

      this.aiExtractor = new AIExtractor(pgDb);
      this.imageGenerator = new StatImageGenerator(pgDb);

      // Send initial heartbeat
      try {
        const now = new Date().toISOString();
        await setAppSetting('stats_processor_last_heartbeat', now);
        logger.debug('Initial stats processor heartbeat sent');
      } catch (error) {
        logger.error('Failed to send initial stats processor heartbeat:', error);
      }

      this.queueListener = startListener(QUEUE_NOTIFY_CHANNEL, (queue) => {
        if (queue === '*' || queue === 'statsProcessing') { this.extractionWake.wake(); void this.gatedTick(this.extractionWake, this.runExtractionTick); }
        if (queue === '*' || queue === 'statsImage') { this.imageWake.wake(); void this.gatedTick(this.imageWake, this.runImageTick); }
      }, { log: (message, error) => logger.warning(`[queue-listener] ${message}`, error ?? '') });

      // Check the extraction queue every 5 seconds (a DB poll only when woken, or every 30 s; every tick while not listening)
      const extractionInterval = setInterval(async () => {
        await this.gatedTick(this.extractionWake, this.runExtractionTick);
      }, 5000);

      // Same for the image queue
      const imageInterval = setInterval(async () => {
        await this.gatedTick(this.imageWake, this.runImageTick);
      }, 5000);

      // Heartbeat every 5 minutes
      const heartbeatInterval = setInterval(async () => {
        if (!this.isRunning || isPaused()) return;
        try {
          const now = new Date().toISOString();
          await setAppSetting('stats_processor_last_heartbeat', now);
          logger.debug('Stats processor heartbeat sent');
        } catch (error) {
          logger.error('Failed to persist stats processor heartbeat:', error);
        }
      }, 5 * 60 * 1000);

      this.intervals = [extractionInterval, imageInterval, heartbeatInterval];

      logger.debug('Stats Processor started successfully');

      // Keep alive
      process.stdin.resume();

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error('Failed to start stats processor:', { message: errorMessage });
      process.exit(1);
    }
  }

  /** Poll when `wake` allows it; a tick skipped because the previous one is still running keeps the wake-up. */
  private async gatedTick(wake: QueueWakeup, tick: () => Promise<boolean>) {
    if (!this.isRunning || !wake.take()) return;
    if (!(await tick())) wake.retry();
  }

  /** Returns true when a job was claimed. */
  private async processExtractionQueue(): Promise<boolean> {
    // Claims left behind by a crashed run go back to pending (or fail once attempts are exhausted); timeouts are minutes long
    if (Date.now() - this.lastAbandonReset >= QUEUE_HOUSEKEEPING_INTERVAL_MS) {
      await resetAbandonedClaims(pgDb, ['statsProcessing', 'statsImage']);
      this.lastAbandonReset = Date.now();
    }

    const [item] = await claimJobs(pgDb, 'statsProcessing', { limit: 1, workerId: this.workerId });
    if (!item) return false;
    if (!this.aiExtractor) {
      await releaseJob(pgDb, 'statsProcessing', item.id);
      return false;
    }

    logger.debug(`Processing AI extraction for submission: ${item.submission_id}`);
    await this.aiExtractor.processSubmission(item.submission_id, item.id);
    return true;
  }

  /** Returns true when a job was claimed. */
  private async processImageQueue(): Promise<boolean> {
    const [item] = await claimJobs(pgDb, 'statsImage', { limit: 1, workerId: this.workerId });
    if (!item) return false;
    if (!this.imageGenerator) {
      await releaseJob(pgDb, 'statsImage', item.id);
      return false;
    }

    logger.debug(`Processing image generation for match: ${item.match_id}`);
    await this.imageGenerator.generateMatchStatImages(item.id, item.match_id);
    return true;
  }

  private shutdown() {
    logger.debug('Stats Processor shutting down...');
    this.isRunning = false;
    for (const interval of this.intervals) {
      clearInterval(interval);
    }
    void Promise.allSettled([this.queueListener?.stop(), this.workerControl?.stop()]).finally(() => process.exit(0));
  }
}

// Global error handlers
process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception in stats processor:', error);
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled rejection in stats processor:', reason);
});

const processor = new StatsProcessor();

process.on('SIGTERM', () => processor['shutdown']());
process.on('SIGINT', () => processor['shutdown']());

processor.start().catch((error) => {
  logger.error('Fatal error starting stats processor:', error);
  process.exit(1);
});
