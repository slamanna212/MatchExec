/**
 * Activity feed (`activity_feed`): logging, queries and retention. Used by the web app, bot, scheduler and stats-processor.
 * Logging never throws (a feed failure must not disrupt match operations). `logFeedEvent` / `deleteFeedEvents` take the
 * executor LAST (default `db`) so a caller that wants the event to commit with its own transaction can pass its `tx`;
 * most callers log after their transaction commits. Inside a transaction use `insertFeedEvent` in a `bestEffort` savepoint
 * (a failed statement would otherwise abort the whole transaction).
 */
import { and, count, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, not, or, sql, type SQL } from 'drizzle-orm';
import { db as defaultDb, type Executor } from '../../lib/db';
import { activityFeed, matches, seriesEvents } from '../../lib/db/schema';
import { logger } from '@/lib/logger';
import type { FeedEventType, FeedPriority } from '@/shared/types';

export type FeedEventRow = typeof activityFeed.$inferSelect;

/** Action-required feed events tied to a match; they are cleared when the match is deleted. */
export const MATCH_ACTION_EVENTS = ['match_scoring_required', 'scorecard_player_matching_required'] as const;

export interface LogFeedEventOptions {
  eventType: FeedEventType;
  priority: FeedPriority;
  title: string;
  description?: string;
  matchId?: string;
  tournamentId?: string;
  /** Defaults to the series the match / tournament belongs to (resolved when the event is written). */
  seriesId?: string;
  metadata?: Record<string, unknown>;
}

/**
 * The series a match or tournament belongs to, as a scalar subquery: a series event that links the match, the
 * tournament, or the tournament the match is part of. NULL when there is none.
 */
function seriesOf(matchId: string | undefined, tournamentId: string | undefined): SQL | null {
  if (!matchId && !tournamentId) return null;
  const conditions: SQL[] = [];
  if (matchId) {
    conditions.push(eq(seriesEvents.match_id, matchId));
    conditions.push(sql`${seriesEvents.tournament_id} = (SELECT ${matches.tournament_id} FROM ${matches} WHERE ${matches.id} = ${matchId})`);
  }
  if (tournamentId) conditions.push(eq(seriesEvents.tournament_id, tournamentId));
  return sql`(SELECT ${seriesEvents.series_id} FROM ${seriesEvents} WHERE ${or(...conditions)} LIMIT 1)`;
}

/** Insert a feed event; throws on failure (use `bestEffort` when calling inside a transaction). */
export async function insertFeedEvent(ex: Executor, options: LogFeedEventOptions): Promise<void> {
  const id = `feed_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  await ex.insert(activityFeed).values({
    id,
    event_type: options.eventType,
    priority: options.priority,
    title: options.title,
    description: options.description ?? null,
    match_id: options.matchId ?? null,
    tournament_id: options.tournamentId ?? null,
    series_id: options.seriesId ?? seriesOf(options.matchId, options.tournamentId),
    metadata: options.metadata ?? null,
  });
}

/**
 * Log an event to the activity feed.
 * Never throws — feed logging must not disrupt match operations.
 */
export async function logFeedEvent(options: LogFeedEventOptions, ex: Executor = defaultDb): Promise<void> {
  try {
    await insertFeedEvent(ex, options);
    logger.debug(`Feed event logged: [${options.eventType}] ${options.title}`);
  } catch (error) {
    // Intentionally swallowed — feed logging is non-critical infrastructure
    logger.error('Failed to log feed event:', error);
  }
}

/**
 * Link the existing feed events of a match / tournament to the series it was just attached to (events logged before
 * the attach). Throws on failure (use `bestEffort` inside a transaction).
 */
export async function linkFeedEventsToSeries(ex: Executor, seriesId: string, target: { matchId?: string | null; tournamentId?: string | null }): Promise<void> {
  const conditions: SQL[] = [];
  if (target.matchId) conditions.push(eq(activityFeed.match_id, target.matchId));
  if (target.tournamentId) {
    conditions.push(eq(activityFeed.tournament_id, target.tournamentId));
    conditions.push(sql`${activityFeed.match_id} IN (SELECT ${matches.id} FROM ${matches} WHERE ${matches.tournament_id} = ${target.tournamentId})`);
  }
  if (conditions.length === 0) return;
  await ex.update(activityFeed).set({ series_id: seriesId }).where(and(isNull(activityFeed.series_id), or(...conditions)));
}

/** Remove feed events of the given types for a match; throws on failure (use `bestEffort` inside a transaction). */
export async function removeFeedEvents(ex: Executor, matchId: string, eventTypes: readonly string[]): Promise<void> {
  if (eventTypes.length === 0) return;
  await ex.delete(activityFeed).where(and(inArray(activityFeed.event_type, [...eventTypes]), eq(activityFeed.match_id, matchId)));
}

/** Remove feed events of the given types for a match (e.g. the "map scoring required" action items). Never throws. */
export async function deleteFeedEvents(matchId: string, eventTypes: readonly string[], ex: Executor = defaultDb): Promise<void> {
  try {
    await removeFeedEvents(ex, matchId, eventTypes);
  } catch (error) {
    logger.error('Error deleting feed events:', error);
  }
}

/** True when an event of this type already exists for the match. */
export async function hasFeedEvent(ex: Executor, eventType: string, matchId: string): Promise<boolean> {
  const [row] = await ex.select({ id: activityFeed.id }).from(activityFeed)
    .where(and(eq(activityFeed.event_type, eventType), eq(activityFeed.match_id, matchId))).limit(1);
  return !!row;
}

export interface FeedQuery {
  limit: number;
  offset: number;
  eventType?: string;
  matchId?: string;
  tournamentId?: string;
  seriesId?: string;
  dateFrom?: Date;
  dateTo?: Date;
}

export interface FeedPage {
  events: FeedEventRow[];
  total: number;
  /** Open (priority 1) events in the filtered feed; part of the ETag so resolving an alert invalidates it. */
  critical: number;
}

/** Count of open (priority 1, "Requires Attention") events: resolving one changes it without changing total / latest. */
const criticalCount = sql<number>`count(*) filter (where ${activityFeed.priority} = 1)`.mapWith(Number);

function feedWhere(query: Omit<FeedQuery, 'limit' | 'offset'>): SQL | undefined {
  const conditions: SQL[] = [
    not(and(eq(activityFeed.event_type, 'match_scoring_required'), isNotNull(activityFeed.match_id), isNull(matches.id))!),
  ];
  if (query.eventType) conditions.push(eq(activityFeed.event_type, query.eventType));
  if (query.matchId) conditions.push(eq(activityFeed.match_id, query.matchId));
  if (query.tournamentId) conditions.push(eq(activityFeed.tournament_id, query.tournamentId));
  if (query.seriesId) conditions.push(eq(activityFeed.series_id, query.seriesId));
  if (query.dateFrom) conditions.push(gte(activityFeed.created_at, query.dateFrom));
  if (query.dateTo) conditions.push(lte(activityFeed.created_at, query.dateTo));
  return and(...conditions);
}

/**
 * Size and newest timestamp of the (filtered) feed: what the first-page ETag is built from, without loading the page.
 * `latest` equals `listFeed(...).events[0].created_at` for the first page.
 */
export async function getFeedFingerprint(ex: Executor, query: Omit<FeedQuery, 'limit' | 'offset'> = {}): Promise<{ total: number; latest: Date | null; critical: number }> {
  const [row] = await ex
    .select({ total: count(), latest: sql<Date | null>`max(${activityFeed.created_at})`.mapWith(activityFeed.created_at), critical: criticalCount })
    .from(activityFeed)
    .leftJoin(matches, eq(matches.id, activityFeed.match_id))
    .where(feedWhere(query));
  return { total: row?.total ?? 0, latest: row?.latest ?? null, critical: row?.critical ?? 0 };
}

/** A page of the feed, newest first. Action items pointing at a deleted match are hidden. */
export async function listFeed(ex: Executor, query: FeedQuery): Promise<FeedPage> {
  const where = feedWhere(query);
  const events = await ex.select({ af: activityFeed }).from(activityFeed)
    .leftJoin(matches, eq(matches.id, activityFeed.match_id))
    .where(where).orderBy(desc(activityFeed.created_at), desc(activityFeed.id)).limit(query.limit).offset(query.offset);
  const [totalRow] = await ex.select({ total: count(), critical: criticalCount }).from(activityFeed)
    .leftJoin(matches, eq(matches.id, activityFeed.match_id)).where(where);
  return { events: events.map((e) => e.af), total: totalRow?.total ?? 0, critical: totalRow?.critical ?? 0 };
}

// ─── Health alerts ────────────────────────────────────────────────────────────

/**
 * Health alert types and the feed title each one is logged with. Rows written before alerts carried
 * `metadata.alert_type` are matched by this title.
 */
export const HEALTH_ALERT_TITLES = {
  scheduler_heartbeat_missing: 'Scheduler Heartbeat Missing',
  stats_processor_heartbeat_missing: 'Stats Processor Not Responding',
  discord_bot_heartbeat_missing: 'Discord Bot Not Responding',
} as const satisfies Record<string, string>;

/**
 * Mark open health alerts resolved: they leave "Requires Attention" (priority 1 -> 2) and get `metadata.resolved_at`
 * (and `resolved_by`). The row stays in the feed as history.
 */
function resolveHealthAlertsWhere(ex: Executor, where: SQL, resolvedBy: 'auto' | 'user') {
  return ex.update(activityFeed)
    .set({
      priority: 2,
      metadata: sql`coalesce(${activityFeed.metadata}, '{}'::jsonb) || jsonb_build_object('resolved_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'resolved_by', ${resolvedBy}::text)`,
    })
    .where(and(eq(activityFeed.event_type, 'health_alert'), eq(activityFeed.priority, 1), where))
    .returning({ id: activityFeed.id });
}

/**
 * Resolve every open alert of `alertType` (the service's heartbeat is fresh again). Returns how many were resolved.
 * Cheap when there is nothing open, so heartbeat checks call it on every healthy tick.
 */
export async function resolveHealthAlerts(ex: Executor, alertType: keyof typeof HEALTH_ALERT_TITLES): Promise<number> {
  const rows = await resolveHealthAlertsWhere(ex, or(
    sql`${activityFeed.metadata}->>'alert_type' = ${alertType}`,
    and(sql`${activityFeed.metadata}->>'alert_type' IS NULL`, eq(activityFeed.title, HEALTH_ALERT_TITLES[alertType])),
  )!, 'auto');
  return rows.length;
}

/** Dismiss one open health alert by id (the user cleared it). False when there is no such open alert. */
export async function dismissHealthAlert(ex: Executor, id: string): Promise<boolean> {
  const rows = await resolveHealthAlertsWhere(ex, eq(activityFeed.id, id), 'user');
  return rows.length > 0;
}

/** Delete action-required events of `eventType` older than `olderThan`. Returns how many were removed. */
export async function purgeFeedEventsOfType(ex: Executor, eventType: string, olderThan: Date): Promise<number> {
  const rows = await ex.delete(activityFeed)
    .where(and(eq(activityFeed.event_type, eventType), lt(activityFeed.created_at, olderThan)))
    .returning({ id: activityFeed.id });
  return rows.length;
}

/** Retention: delete every event older than `retentionDays`. Returns how many were removed. */
export async function purgeFeedEventsOlderThan(ex: Executor, retentionDays: number): Promise<number> {
  const rows = await ex.delete(activityFeed)
    .where(lt(activityFeed.created_at, sql`now() - make_interval(days => ${retentionDays})`))
    .returning({ id: activityFeed.id });
  return rows.length;
}
