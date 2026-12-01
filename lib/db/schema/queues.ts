// Initially generated from the SQLite baseline (Stage 0.5); now maintained by hand.
import { pgTable, text, integer, timestamp, jsonb, index, uniqueIndex, unique, check, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { matchGames, matches } from './matches';
import { series } from './series';
import { scorecardSubmissions } from './stats';
import type { SeriesUpdateKind, SeriesUpdatePayload } from '../../../shared/series-types';

// ─── Shared queue columns ────────────────────────────────────────────────────
// Every queue table carries the worker-claim columns used by src/lib/queues/worker.ts (claimJobs / completeJob /
// failJob / releaseJob) plus a status with a CHECK constraint and a (status, created_at) index for the claim query.
// Builders are created per call: Drizzle column builders must not be shared between tables.

const QUEUE_STATUSES = ['pending', 'processing', 'completed', 'failed'] as const;
const SENT_STATUSES = ['pending', 'processing', 'sent', 'failed'] as const;
type StatusVariant = 'completed' | 'sent';
type StatusSet = typeof QUEUE_STATUSES | typeof SENT_STATUSES;
type StatusesFor<V extends StatusVariant> = V extends 'sent' ? typeof SENT_STATUSES : typeof QUEUE_STATUSES;
const statusesFor = <V extends StatusVariant>(variant: V) => (variant === 'sent' ? SENT_STATUSES : QUEUE_STATUSES) as StatusesFor<V>;

const tz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const updatedAt = () => tz('updated_at').notNull().defaultNow().$onUpdate(() => new Date());

/** status + attempts / backoff / claim columns. `'sent'` selects the pending/processing/sent/failed status set. */
function queueColumns<V extends StatusVariant = 'completed'>(variant: V = 'completed' as V) {
  return {
    status: text('status', { enum: statusesFor(variant) }).notNull().default('pending'),
    attempts: integer('attempts').notNull().default(0),
    max_attempts: integer('max_attempts').notNull().default(5),
    created_at: tz('created_at').notNull().defaultNow(),
    processed_at: tz('processed_at'),
    last_error: text('last_error'),
    claimed_at: tz('claimed_at'),
    claimed_by: text('claimed_by'),
    next_attempt_at: tz('next_attempt_at'),
  };
}

type QueueTableRefs = { status: AnyPgColumn; created_at: AnyPgColumn };

function queueStatusCheck(table: string, t: QueueTableRefs, variant: StatusVariant = 'completed') {
  const statuses: StatusSet = statusesFor(variant);
  return check(`${table}_status_check`, sql`${t.status} IN (${sql.raw(statuses.map((s) => `'${s}'`).join(', '))})`);
}

/** The claim index `idx_<table>_status_created` and the status CHECK constraint (`'sent'` as for queueColumns). */
function queueIndexes(table: string, t: QueueTableRefs, variant: StatusVariant = 'completed') {
  return [index(`idx_${table}_status_created`).on(t.status, t.created_at), queueStatusCheck(table, t, variant)];
}

export const discordAnnouncementQueue = pgTable('discord_announcement_queue', {
  id: text('id').primaryKey(),
  // Holds a match id OR a tournament id (tournament announcements / status updates / winner), so no FK to matches.
  match_id: text('match_id').notNull(),
  announcement_type: text('announcement_type'),
  announcement_data: jsonb('announcement_data').$type<Record<string, unknown>>(),
  ...queueColumns(),
  posted_at: tz('posted_at'),
  scheduled_for: tz('scheduled_for'),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_announcement_queue', t),
]);

export const discordBotRequests = pgTable('discord_bot_requests', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>(),
  result: jsonb('result').$type<Record<string, unknown>>(),
  ...queueColumns(),
  updated_at: updatedAt(),
}, (t) => [
  ...queueIndexes('discord_bot_requests', t),
]);

export const discordDeletionQueue = pgTable('discord_deletion_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull(),
  ...queueColumns(),
}, (t) => [
  ...queueIndexes('discord_deletion_queue', t),
]);

export const discordHealthAlertQueue = pgTable('discord_health_alert_queue', {
  id: text('id').primaryKey(),
  severity: text('severity').notNull().default("critical"),
  title: text('title').notNull(),
  description: text('description'),
  ...queueColumns(),
  posted_at: tz('posted_at'),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_health_alert_queue', t),
]);

export const discordSeriesUpdateQueue = pgTable('discord_series_update_queue', {
  id: text('id').primaryKey(),
  series_id: text('series_id').notNull().references(() => series.id, { onDelete: 'cascade' }),
  /** SeriesUpdateKind (shared/series-types.ts). */
  kind: text('kind').$type<SeriesUpdateKind>().notNull(),
  /** Dedupes repeated posts, e.g. 'week:3'. NULL never collides (NULLs are distinct in the unique index). */
  dedupe_key: text('dedupe_key'),
  payload: jsonb('payload').$type<SeriesUpdatePayload>().notNull().default({}),
  ...queueColumns(),
  external_message_id: text('external_message_id'),
}, (t) => [
  unique('discord_series_update_queue_dedupe_unique').on(t.series_id, t.kind, t.dedupe_key),
  ...queueIndexes('discord_series_update_queue', t),
]);

export const discordMapCodeQueue = pgTable('discord_map_code_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  user_id: text('user_id'),
  map_name: text('map_name'),
  map_code: text('map_code'),
  ...queueColumns(),
}, (t) => [
  ...queueIndexes('discord_map_code_queue', t),
  index('idx_discord_map_code_queue_match').on(t.match_id),
]);

export const discordMatchEditQueue = pgTable('discord_match_edit_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  ...queueColumns(),
}, (t) => [
  index('idx_discord_match_edit_queue_match_id').on(t.match_id),
  ...queueIndexes('discord_match_edit_queue', t),
]);

export const discordMatchReminderQueue = pgTable('discord_match_reminder_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  reminder_type: text('reminder_type').notNull(),
  ...queueColumns(),
  scheduled_for: tz('scheduled_for').notNull(),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_match_reminder_queue', t),
  index('idx_discord_match_reminder_queue_match').on(t.match_id),
]);

export const discordMatchStartQueue = pgTable('discord_match_start_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  ...queueColumns(),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_match_start_queue', t),
  index('idx_discord_match_start_queue_match').on(t.match_id),
]);

export const discordMatchWinnerQueue = pgTable('discord_match_winner_queue', {
  id: text('id').primaryKey(),
  // Holds a match id OR a tournament id (tournament announcements / status updates / winner), so no FK to matches.
  match_id: text('match_id').notNull(),
  match_name: text('match_name'),
  game_id: text('game_id'),
  winner: text('winner'),
  winning_team_name: text('winning_team_name'),
  winning_players: jsonb('winning_players').$type<string[]>(),
  team1_score: integer('team1_score'),
  team2_score: integer('team2_score'),
  total_maps: integer('total_maps'),
  ...queueColumns(),
  sent_at: tz('sent_at'),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_match_winner_queue', t),
]);

export const discordPlayerReminderQueue = pgTable('discord_player_reminder_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  user_id: text('user_id').notNull(),
  reminder_type: text('reminder_type').notNull(),
  reminder_time: tz('reminder_time'),
  ...queueColumns(),
  scheduled_for: tz('scheduled_for').notNull(),
  sent_at: tz('sent_at'),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_player_reminder_queue', t),
  index('idx_discord_player_reminder_queue_match').on(t.match_id),
]);

export const discordReminderQueue = pgTable('discord_reminder_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  reminder_type: text('reminder_type').notNull(),
  minutes_before: integer('minutes_before').notNull(),
  reminder_time: tz('reminder_time'),
  ...queueColumns(),
  scheduled_for: tz('scheduled_for').notNull(),
  sent_at: tz('sent_at'),
  external_message_id: text('external_message_id'),
}, (t) => [
  uniqueIndex('idx_discord_reminder_queue_unique_match_reminder').on(t.match_id, t.reminder_type).where(sql`${t.status} NOT IN ('failed')`),
  ...queueIndexes('discord_reminder_queue', t),
]);

export const discordScoreNotificationQueue = pgTable('discord_score_notification_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  // The GAME id (games.id, e.g. 'overwatch2') used for the embed's game display - not match_games.id (the SQLite FK was never enforced).
  game_id: text('game_id').notNull(),
  map_id: text('map_id'),
  game_number: integer('game_number'),
  winner: text('winner'),
  winning_team_name: text('winning_team_name'),
  winning_players: jsonb('winning_players').$type<string[]>(),
  ...queueColumns(),
  sent_at: tz('sent_at'),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_score_notification_queue', t),
  index('idx_discord_score_notification_queue_match').on(t.match_id),
]);

export const discordScorecardPromptQueue = pgTable('discord_scorecard_prompt_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  match_game_id: text('match_game_id').notNull().references(() => matchGames.id, { onDelete: 'cascade' }),
  map_name: text('map_name'),
  ...queueColumns('sent'),
  updated_at: updatedAt(),
  external_message_id: text('external_message_id'),
}, (t) => [
  ...queueIndexes('discord_scorecard_prompt_queue', t, 'sent'),
  index('idx_discord_scorecard_prompt_queue_match').on(t.match_id),
  index('idx_discord_scorecard_prompt_queue_match_game').on(t.match_game_id),
]);

export const discordStatsReportQueue = pgTable('discord_stats_report_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  ...queueColumns(),
}, (t) => [
  unique('discord_stats_report_queue_match_id_unique').on(t.match_id),
  ...queueIndexes('discord_stats_report_queue', t),
]);

export const discordStatusUpdateQueue = pgTable('discord_status_update_queue', {
  id: text('id').primaryKey(),
  // Holds a match id OR a tournament id (tournament announcements / status updates / winner), so no FK to matches.
  match_id: text('match_id').notNull(),
  new_status: text('new_status'),
  ...queueColumns(),
}, (t) => [
  ...queueIndexes('discord_status_update_queue', t),
]);

export const discordVoiceAnnouncementQueue = pgTable('discord_voice_announcement_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  announcement_type: text('announcement_type').notNull(),
  blue_team_voice_channel: text('blue_team_voice_channel'),
  red_team_voice_channel: text('red_team_voice_channel'),
  first_team: text('first_team'),
  ...queueColumns(),
  updated_at: updatedAt(),
  completed_at: tz('completed_at'),
  timeout_at: tz('timeout_at'),
  first_attempted_at: tz('first_attempted_at'),
}, (t) => [
  ...queueIndexes('discord_voice_announcement_queue', t),
  index('idx_discord_voice_announcement_queue_match').on(t.match_id),
]);

export const discordWinnerVoteQueue = pgTable('discord_winner_vote_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  match_game_id: text('match_game_id').notNull().references(() => matchGames.id, { onDelete: 'cascade' }),
  map_name: text('map_name'),
  ...queueColumns('sent'),
  updated_at: updatedAt(),
  external_message_id: text('external_message_id'),
}, (t) => [
  index('idx_winner_vote_queue_status').on(t.status, t.created_at),
  queueStatusCheck('discord_winner_vote_queue', t, 'sent'),
  index('idx_winner_vote_queue_match').on(t.match_id),
  index('idx_winner_vote_queue_match_game').on(t.match_game_id),
]);

export const statsImageQueue = pgTable('stats_image_queue', {
  id: text('id').primaryKey(),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  ...queueColumns(),
  updated_at: updatedAt(),
}, (t) => [
  ...queueIndexes('stats_image_queue', t),
  index('idx_stats_image_queue_match').on(t.match_id),
]);

export const statsProcessingQueue = pgTable('stats_processing_queue', {
  id: text('id').primaryKey(),
  submission_id: text('submission_id').notNull().references(() => scorecardSubmissions.id, { onDelete: 'cascade' }),
  match_id: text('match_id').notNull().references(() => matches.id, { onDelete: 'cascade' }),
  match_game_id: text('match_game_id').notNull().references(() => matchGames.id, { onDelete: 'cascade' }),
  ...queueColumns(),
  updated_at: updatedAt(),
}, (t) => [
  ...queueIndexes('stats_processing_queue', t),
  index('idx_stats_processing_queue_match').on(t.match_id),
  index('idx_stats_processing_queue_match_game').on(t.match_game_id),
  index('idx_stats_processing_queue_submission').on(t.submission_id),
]);
