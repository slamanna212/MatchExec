/**
 * Registry of every queue / job table a worker polls (plan 1.4). All 20 share the same worker columns:
 * status, attempts, max_attempts, claimed_at, claimed_by, next_attempt_at, last_error, processed_at.
 */
import { isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  discordAnnouncementQueue, discordBotRequests, discordDeletionQueue, discordHealthAlertQueue, discordMapCodeQueue,
  discordMatchEditQueue, discordMatchReminderQueue, discordMatchStartQueue, discordMatchWinnerQueue,
  discordPlayerReminderQueue, discordReminderQueue, discordScoreNotificationQueue, discordScorecardPromptQueue,
  discordSeriesUpdateQueue, discordStatsReportQueue, discordStatusUpdateQueue, discordVoiceAnnouncementQueue, discordWinnerVoteQueue,
  statsImageQueue, statsProcessingQueue,
} from '../../../lib/db/schema';

export const QUEUE_TABLES = {
  announcement: discordAnnouncementQueue,
  botRequest: discordBotRequests,
  deletion: discordDeletionQueue,
  healthAlert: discordHealthAlertQueue,
  mapCode: discordMapCodeQueue,
  matchEdit: discordMatchEditQueue,
  matchReminder: discordMatchReminderQueue,
  matchStart: discordMatchStartQueue,
  matchWinner: discordMatchWinnerQueue,
  playerReminder: discordPlayerReminderQueue,
  reminder: discordReminderQueue,
  scoreNotification: discordScoreNotificationQueue,
  scorecardPrompt: discordScorecardPromptQueue,
  seriesUpdate: discordSeriesUpdateQueue,
  statsReport: discordStatsReportQueue,
  statusUpdate: discordStatusUpdateQueue,
  voiceAnnouncement: discordVoiceAnnouncementQueue,
  winnerVote: discordWinnerVoteQueue,
  statsImage: statsImageQueue,
  statsProcessing: statsProcessingQueue,
} as const;

export type QueueName = keyof typeof QUEUE_TABLES;
export type QueueRow<N extends QueueName> = (typeof QUEUE_TABLES)[N]['$inferSelect'];

export const QUEUE_NAMES = Object.keys(QUEUE_TABLES) as QueueName[];

/** Queues the bot's main tick drains (voice and bot requests have their own loops; the stats queues belong to the stats processor). */
export const BOT_MAIN_QUEUES = [
  'announcement', 'deletion', 'statusUpdate', 'reminder', 'playerReminder', 'scoreNotification', 'matchWinner', 'matchEdit',
  'healthAlert', 'seriesUpdate', 'statsReport', 'mapCode', 'winnerVote', 'scorecardPrompt',
] as const satisfies readonly QueueName[];

/** Worker housekeeping (abandoned-claim reset, bot request cleanup) runs at most this often: its timeouts are minutes long. */
export const QUEUE_HOUSEKEEPING_INTERVAL_MS = 60_000;

/** Terminal "success" status: `sent` for the two prompt queues, `completed` for the rest. */
export type FinalStatus = 'completed' | 'sent';

export interface QueueConfig {
  /** A claim older than this is considered abandoned (worker crashed). */
  abandonAfterMs: number;
  /** What to do with an abandoned claim: put it back to pending (default) or fail it (non-idempotent work). */
  onAbandon: 'retry' | 'fail';
}

const DEFAULT_CONFIG: QueueConfig = { abandonAfterMs: 5 * 60_000, onAbandon: 'retry' };

const OVERRIDES: Partial<Record<QueueName, Partial<QueueConfig>>> = {
  // Voice lines are short; the old per-row timeout was 2 minutes.
  voiceAnnouncement: { abandonAfterMs: 2 * 60_000 },
  // Bot requests are RPC calls (create/delete channels); replaying one would duplicate side effects and the
  // caller has long given up (it polls for <= 45s), so an abandoned one just fails.
  botRequest: { abandonAfterMs: 5 * 60_000, onAbandon: 'fail' },
  // AI extraction can legitimately run for a few minutes.
  statsProcessing: { abandonAfterMs: 10 * 60_000 },
  statsImage: { abandonAfterMs: 10 * 60_000 },
};

export function queueConfig(queue: QueueName): QueueConfig {
  return { ...DEFAULT_CONFIG, ...OVERRIDES[queue] };
}

/**
 * Extra "ready to work on" conditions beyond `status = 'pending'` and a due `next_attempt_at`. `claimJobs` and the
 * `readyQueues` probe both apply them, so a row that is not ready is never claimed (and handed straight back).
 */
const READY_WHERE: Partial<Record<QueueName, () => SQL>> = {
  announcement: () => or(isNull(discordAnnouncementQueue.scheduled_for), lte(discordAnnouncementQueue.scheduled_for, sql`now()`))!,
  reminder: () => lte(discordReminderQueue.reminder_time, sql`now()`),
  playerReminder: () => lte(discordPlayerReminderQueue.reminder_time, sql`now()`),
  // A regular match's winner post waits until every map result has been posted (map posts are held back until stats are
  // assigned in stats-enabled matches), with a 30 minute bypass so a stuck map never blocks it for good. The queue
  // column is written out in full: inside the subquery an unqualified "match_id" would resolve to match_games.
  matchWinner: () => sql`(${discordMatchWinnerQueue.winner} = 'tournament'
    OR ${discordMatchWinnerQueue.created_at} <= now() - interval '30 minutes'
    OR NOT EXISTS (SELECT 1 FROM "match_games" mg WHERE mg."match_id" = "discord_match_winner_queue"."match_id" AND mg."round" > 0 AND mg."discord_notified" = false))`,
};

export function queueReadyWhere(queue: QueueName): SQL | undefined {
  return READY_WHERE[queue]?.();
}

/** Queues that record the id of the Discord message they posted (`external_message_id`). */
export const EXTERNAL_RESULT_QUEUES = [
  'announcement', 'healthAlert', 'matchReminder', 'matchStart', 'matchWinner', 'playerReminder', 'reminder',
  'scoreNotification', 'scorecardPrompt', 'seriesUpdate', 'winnerVote',
] as const satisfies readonly QueueName[];
export type ExternalResultQueue = (typeof EXTERNAL_RESULT_QUEUES)[number];

/** The columns every queue table shares, loosely typed so generic worker code can build queries. */
export interface WorkerColumns {
  id: AnyPgColumn;
  status: AnyPgColumn;
  attempts: AnyPgColumn;
  max_attempts: AnyPgColumn;
  claimed_at: AnyPgColumn;
  claimed_by: AnyPgColumn;
  next_attempt_at: AnyPgColumn;
  last_error: AnyPgColumn;
  processed_at: AnyPgColumn;
  created_at: AnyPgColumn;
}

export function workerColumns(queue: QueueName): { table: PgTable; c: WorkerColumns } {
  const table = QUEUE_TABLES[queue];
  return { table, c: table as unknown as WorkerColumns };
}
