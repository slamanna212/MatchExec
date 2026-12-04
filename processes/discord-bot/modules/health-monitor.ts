import type { AnnouncementHandler } from './announcement-handler';
import { logger } from '../../../src/lib/logger/server';
import { getAppSetting } from '../../../src/lib/settings';
import { getHealthAlertLastSent, markHealthAlertSent } from '../../../src/lib/health-alerts';
import { HEALTH_ALERT_TITLES, logFeedEvent, resolveHealthAlerts } from '../../../src/lib/feed-helpers';
import { db } from '../../../lib/db';

interface HealthAlertConfig {
  type: string;
  severity: 'critical' | 'warning';
  title: string;
  description: string;
}

export class HealthMonitor {
  private monitoringIntervals: NodeJS.Timeout[] = [];
  private lastSchedulerHeartbeat: Date | null = null;
  private readonly SCHEDULER_CHECK_INTERVAL = 2 * 60 * 1000; // 2 minutes
  private readonly SCHEDULER_TIMEOUT_THRESHOLD = 10 * 60 * 1000; // 10 minutes
  private readonly STATS_PROCESSOR_TIMEOUT_THRESHOLD = 10 * 60 * 1000; // 10 minutes
  private readonly RATE_LIMIT_WINDOW = 60 * 60 * 1000; // 1 hour

  constructor(
    private announcementHandler: AnnouncementHandler
  ) {}

  /**
   * Start all health monitoring tasks
   */
  async start(): Promise<void> {
    logger.info('Starting health monitoring...');

    // Monitor scheduler and stats-processor heartbeats every 2 minutes
    const schedulerInterval = setInterval(() => {
      this.checkSchedulerHeartbeat();
      this.checkStatsProcessorHeartbeat();
    }, this.SCHEDULER_CHECK_INTERVAL);
    this.monitoringIntervals.push(schedulerInterval);

    logger.info('Health monitoring started');
  }

  /**
   * Stop all health monitoring tasks
   */
  stop(): void {
    logger.info('Stopping health monitoring...');
    this.monitoringIntervals.forEach(interval => clearInterval(interval));
    this.monitoringIntervals = [];
  }

  /**
   * Report a health issue and send alert if not rate-limited
   */
  async reportHealthIssue(config: HealthAlertConfig): Promise<void> {
    try {
      // Check if we can send this alert (rate limiting)
      const canSend = await this.checkRateLimit(config.type);

      if (!canSend) {
        logger.debug(`Health alert rate-limited: ${config.type}`);
        return;
      }

      // Send the alert to Discord
      await this.announcementHandler.postHealthAlert({
        severity: config.severity,
        title: config.title,
        description: config.description
      });

      // Log to activity feed
      await logFeedEvent({
        eventType: 'health_alert',
        priority: 1,
        title: config.title,
        description: config.description,
        metadata: { alert_type: config.type },
      });

      // Update last sent timestamp
      await this.updateRateLimit(config.type);

      logger.info(`Health alert sent: ${config.type} - ${config.title}`);
    } catch (error) {
      logger.error('Error reporting health issue:', error);
    }
  }

  /**
   * Check scheduler heartbeat and alert if missing
   */
  private async checkSchedulerHeartbeat(): Promise<void> {
    try {
      // Fetch last heartbeat from database
      const heartbeat = await getAppSetting('scheduler_last_heartbeat');

      if (!heartbeat) {
        logger.debug('No scheduler heartbeat found in database yet');
        return;
      }

      const lastHeartbeat = new Date(heartbeat);
      const now = new Date();
      const timeSinceHeartbeat = now.getTime() - lastHeartbeat.getTime();

      // Check if heartbeat is missing (exceeded threshold)
      if (timeSinceHeartbeat > this.SCHEDULER_TIMEOUT_THRESHOLD) {
        const minutesAgo = Math.floor(timeSinceHeartbeat / 60000);

        await this.reportHealthIssue({
          type: 'scheduler_heartbeat_missing',
          severity: 'critical',
          title: HEALTH_ALERT_TITLES.scheduler_heartbeat_missing,
          description: `The scheduler has not sent a heartbeat in ${minutesAgo} minutes. Last heartbeat: ${lastHeartbeat.toISOString()}`
        });
      } else {
        await this.resolveRecovered('scheduler_heartbeat_missing');
      }
    } catch (error) {
      logger.error('Error checking scheduler heartbeat:', error);
    }
  }

  /**
   * Check stats-processor heartbeat and alert if missing
   */
  private async checkStatsProcessorHeartbeat(): Promise<void> {
    try {
      const heartbeat = await getAppSetting('stats_processor_last_heartbeat');

      if (!heartbeat) {
        logger.debug('No stats-processor heartbeat found in database yet');
        return;
      }

      const lastHeartbeat = new Date(heartbeat);
      const now = new Date();
      const timeSinceHeartbeat = now.getTime() - lastHeartbeat.getTime();

      if (timeSinceHeartbeat > this.STATS_PROCESSOR_TIMEOUT_THRESHOLD) {
        const minutesAgo = Math.floor(timeSinceHeartbeat / 60000);

        await this.reportHealthIssue({
          type: 'stats_processor_heartbeat_missing',
          severity: 'critical',
          title: HEALTH_ALERT_TITLES.stats_processor_heartbeat_missing,
          description: `The stats processor has not sent a heartbeat in ${minutesAgo} minutes. Last heartbeat: ${lastHeartbeat.toISOString()}`
        });
      } else {
        await this.resolveRecovered('stats_processor_heartbeat_missing');
      }
    } catch (error) {
      logger.error('Error checking stats-processor heartbeat:', error);
    }
  }

  /**
   * The heartbeat is fresh: clear any open feed alert for it from "Requires Attention" (kept in the feed as resolved).
   */
  private async resolveRecovered(alertType: keyof typeof HEALTH_ALERT_TITLES): Promise<void> {
    try {
      const resolved = await resolveHealthAlerts(db, alertType);
      if (resolved > 0) logger.info(`Health alert resolved: ${alertType} (${resolved} feed event(s))`);
    } catch (error) {
      logger.error(`Error resolving health alert ${alertType}:`, error);
    }
  }

  /**
   * Check if an alert can be sent based on rate limiting (1 per hour)
   */
  private async checkRateLimit(alertType: string): Promise<boolean> {
    try {
      const lastSent = await getHealthAlertLastSent(alertType);

      if (!lastSent) {
        // No record exists, can send
        return true;
      }

      const now = new Date();
      const timeSinceLastAlert = now.getTime() - lastSent.getTime();

      // Can send if more than 1 hour has passed
      return timeSinceLastAlert > this.RATE_LIMIT_WINDOW;
    } catch (error) {
      logger.error('Error checking rate limit:', error);
      // On error, allow sending to ensure critical alerts get through
      return true;
    }
  }

  /**
   * Update the last sent timestamp for an alert type
   */
  private async updateRateLimit(alertType: string): Promise<void> {
    try {
      await markHealthAlertSent(alertType);
    } catch (error) {
      logger.error('Error updating rate limit:', error);
    }
  }

  /**
   * Report database error
   */
  async reportDatabaseError(errorDetails: string): Promise<void> {
    await this.reportHealthIssue({
      type: 'database_error',
      severity: 'critical',
      title: 'Database Error',
      description: `A critical database error occurred: ${errorDetails}`
    });
  }

  /**
   * Report process crash
   */
  async reportProcessCrash(processName: string, errorDetails: string): Promise<void> {
    await this.reportHealthIssue({
      type: `process_crash_${processName}`,
      severity: 'critical',
      title: `Process Crash: ${processName}`,
      description: `The ${processName} process has crashed: ${errorDetails}`
    });
  }

  /**
   * Report queue overflow
   */
  async reportQueueOverflow(queueSize: number, threshold: number): Promise<void> {
    await this.reportHealthIssue({
      type: 'queue_overflow',
      severity: 'warning',
      title: 'Discord Queue Overflow',
      description: `Discord operation queue has ${queueSize} items (threshold: ${threshold}). This may indicate the bot is falling behind on processing requests.`
    });
  }
}
