import type { Client, Message } from 'discord.js';
import type { ScorecardHandler } from './scorecard-handler';
import type { WinnerVoteHandler } from './winner-vote-handler';
import type { StatsReportHandler } from './stats-report-handler';
import type { SeriesUpdateHandler } from './series-update-handler';
import { EmbedBuilder, AttachmentBuilder } from 'discord.js';
import { eq, type SQL } from 'drizzle-orm';
import { sendDM, buildCommanderAssignedEmbed } from './dm-builder';
import { loadImage, imageExtension } from '../utils/image-source';
import type { DiscordSettings } from '../../../shared/types';
import { getAnyDiscordSettings } from '../../../src/lib/settings';
import type { AnnouncementHandler } from './announcement-handler';
import type { ReminderHandler } from './reminder-handler';
import type { EventHandler } from './event-handler';
import type { VoiceHandler } from './voice-handler';
import type { SettingsManager } from './settings-manager';
import { logger } from '../../../src/lib/logger/server';
import { capTitle } from './utils';
import { cleanMapId } from '../../../src/lib/utils/map-utils';
import { db as pgDb, type Executor } from '../../../lib/db';
import { matches } from '../../../lib/db/schema';
import { getGameDisplay, getMapNameById } from '../../../src/lib/games';
import { getMatch, getMatchName, mapIdsOf } from '../../../src/lib/matches';
import { getTournamentAnnouncementContext, getTournamentEventImage } from '../../../src/lib/tournaments';
import {
  deleteMessages, getAnnouncementMessage, listAllMessages, listAnnouncementMessages, recordMessage, setAnnouncementThread,
} from '../../../src/lib/discord-messages';
import {
  alreadyPosted, claimJobs, completeJob, expireOldBotRequests, failJob, makeWorkerId, purgeFinished,
  BOT_MAIN_QUEUES as MAIN_TICK_QUEUES, QUEUE_HOUSEKEEPING_INTERVAL_MS as HOUSEKEEPING_INTERVAL_MS,
  readyQueues, recordExternalResult, releaseJob, resetAbandonedClaims,
  type CompleteOptions, type ExternalResultQueue, type FailOptions, type QueueName, type QueueRow,
} from '../../../src/lib/discord-queues';
import { deleteTrackedVoiceChannel } from './voice-channel-emptiness-monitor';
import { listAutoVoiceChannels, scheduleVoiceCleanup, trackAutoVoiceChannels } from '../../../src/lib/matches/voice';
import { getMatchTeams, setTeamVoiceChannel } from '../../../src/lib/matches/teams';
import { DEFAULT_MATCH_START_DELAY_SECONDS } from '../../../shared/announcer';

// Queue rows come from the Discord queues module (src/lib/queues): claimed atomically, retried with backoff,
// abandoned claims reset. Match and tournament data are read through the matches / tournaments domains (Postgres).

interface MatchEditData {
  id: string;
  name: string;
  description: string;
  game_id: string;
  rules: string;
  maps: string[] | null;
  livestream_link: string | null;
  start_date: string | null;
  event_image_url: string | null;
}

interface MatchMessageRecord {
  message_id: string;
  channel_id: string;
  thread_id: string | null;
  discord_event_id: string | null;
}

type BotRequest = QueueRow<'botRequest'>;

/**
 * Type for request handler functions
 */
type RequestHandler = (processor: QueueProcessor, request: BotRequest) => Promise<void>;

/**
 * Handles voice channel creation requests
 */
function voiceTeamName(index: number, count: number): string {
  if (count === 1) return 'all';
  return ['blue', 'red'][index] ?? `team${index + 1}`;
}

function voiceTeamOrder(name: string): number {
  if (name === 'all' || name === 'blue') return 0;
  if (name === 'red') return 1;
  return Number(name.replace('team', '')) - 1;
}

const creatingMatches = new Map<string, Promise<void>>();

/** The match winner post waits this long after it was queued so the last map winner embed goes out first. */
const WINNER_NOTIFICATION_DELAY_MS = 15_000;
async function handleVoiceChannelCreate(processor: QueueProcessor, request: BotRequest): Promise<void> {
  const key = String((request.data as { matchId?: string })?.matchId);
  const previous = creatingMatches.get(key) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(() => createVoiceChannels(processor, request));
  creatingMatches.set(key, current);
  try { await current; } finally { if (creatingMatches.get(key) === current) creatingMatches.delete(key); }
}

async function createVoiceChannels(processor: QueueProcessor, request: BotRequest): Promise<void> {
  const requestData = (request.data ?? {}) as {
    matchId?: string; categoryId?: string; blueChannelName?: string; redChannelName?: string;
    isSingleTeam?: boolean; channelNames?: string[];
  };
  const { matchId, categoryId, blueChannelName, redChannelName, isSingleTeam } = requestData;
  // N-team aware: channelNames is the preferred payload shape (one name per
  // team). Falls back to the legacy blueChannelName/redChannelName pair for
  // requests queued by an older version of the caller.
  const channelNames: string[] = Array.isArray(requestData.channelNames) && requestData.channelNames.length > 0
    ? requestData.channelNames
    : [blueChannelName as string, ...(!isSingleTeam && redChannelName ? [redChannelName] : [])];

  logger.debug(`Creating ${channelNames.length} voice channel(s) for match ${matchId} in category ${categoryId}`);

  try {
    const ex = processor['queueDb'];
    if (!matchId) throw new Error('Missing match ID');
    const match = await getMatch(ex, matchId);
    if (!match || ['complete', 'cancelled'].includes(match.status)) {
      await scheduleVoiceCleanup(ex, matchId);
      throw new Error('Match is no longer eligible for voice channel creation');
    }
    const existing = (await listAutoVoiceChannels(ex, matchId)).sort((a, b) => voiceTeamOrder(a.team_name) - voiceTeamOrder(b.team_name));
    if (existing.some((row) => row.cleanup_after)) throw new Error('Previous voice channels are awaiting cleanup');
    if (existing.length > 0 && existing.length !== channelNames.length) {
      await scheduleVoiceCleanup(ex, matchId, true);
      throw new Error('Incomplete voice channel creation is awaiting cleanup');
    }
    const settings = await getAnyDiscordSettings(ex);

    if (!settings?.guild_id) {
      throw new Error('Guild ID not configured');
    }

    const guild = await processor['client'].guilds.fetch(settings.guild_id);

    const channelIds: string[] = existing.map((row) => row.channel_id);
    const createdChannels: Array<{ id: string; delete: () => Promise<unknown> }> = [];
    try {
      for (const name of existing.length ? [] : channelNames) {
        const channel = await guild.channels.create({
          name,
          type: 2,
          parent: categoryId,
          reason: `MatchExec voice match ${matchId}`,
        });
        logger.info(`Created auto voice channel ${channel.id} for match ${matchId}`);
        createdChannels.push(channel);
        channelIds.push(channel.id);
        // Commit ownership before creating another channel or reporting the result.
        await trackAutoVoiceChannels(ex, matchId, [{ channelId: channel.id,
          teamName: voiceTeamName(channelIds.length - 1, channelNames.length) }]);
      }
    } catch (createError) {
      // Don't leave orphaned channels behind when a later creation fails
      for (const created of createdChannels) {
        try {
          await trackAutoVoiceChannels(ex, matchId, [{ channelId: created.id, teamName: 'all' }]);
          await scheduleVoiceCleanup(ex, matchId, true);
          const row = (await listAutoVoiceChannels(ex, matchId)).find((r) => r.channel_id === created.id)!;
          await deleteTrackedVoiceChannel(processor['client'], ex, row);
        } catch (cleanupError) {
          logger.warning(`⚠️ Failed to clean up voice channel ${created.id} after partial failure:`, cleanupError instanceof Error ? cleanupError.message : 'Unknown');
        }
      }
      throw createError;
    }

    await ex.transaction(async (tx) => {
      const [latest] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
      if (!latest || ['complete', 'cancelled'].includes(latest.status)) {
        await scheduleVoiceCleanup(tx, matchId);
        return;
      }
      const teams = (await getMatchTeams(tx, matchId)).filter((team) => !team.is_reserve);
      for (let i = 0; i < teams.length; i++) {
        const channelId = channelIds.length === 1 ? channelIds[0] : channelIds[i];
        if (channelId) await setTeamVoiceChannel(tx, teams[i].id, channelId);
      }
    });

    logger.debug(`✅ Voice channel(s) created: ${channelIds.join(', ')}`);

    await processor['finish']('botRequest', request.id, {
      set: { result: { success: true, channelIds, blueChannelId: channelIds[0], redChannelId: channelIds[1] } },
    });
  } catch (error) {
    logger.error(`❌ Error creating voice channels:`, error);
    // Never replayed: creating channels twice would orphan the first set.
    await processor['fail']('botRequest', request.id, error, {
      permanent: true,
      set: { result: { success: false, message: error instanceof Error ? error.message : 'Unknown error' } },
    });
  }
}

/**
 * Handles voice channel deletion requests
 */
async function handleVoiceChannelDelete(processor: QueueProcessor, request: BotRequest): Promise<void> {
  const { channelId, matchId } = (request.data ?? {}) as { channelId: string; matchId?: string };
  if (!channelId || !matchId) {
    await processor['fail']('botRequest', request.id, 'Missing channel/match ID', { permanent: true });
    return;
  }
  // Old deployments removed tracking at enqueue time. Restore it before acknowledging the handoff.
  await trackAutoVoiceChannels(processor['queueDb'], matchId, [{ channelId, teamName: 'all' }]);
  const match = await getMatch(processor['queueDb'], matchId);
  if (!match || ['complete', 'cancelled'].includes(match.status)) await scheduleVoiceCleanup(processor['queueDb'], matchId);
  await processor['finish']('botRequest', request.id, { set: { result: { success: true, message: 'Handed off to durable voice cleanup' } } });
}

/**
 * Handles voice test requests
 */
async function handleVoiceTest(processor: QueueProcessor, request: BotRequest): Promise<void> {
  const { userId, voiceId } = (request.data ?? {}) as { userId: string; voiceId?: string };

  if (processor['processingVoiceTests'].has(userId)) {
    // Another test for this user is running: hand the claim back and pick it up on a later tick
    await processor['release']('botRequest', request.id);
    return;
  }

  processor['processingVoiceTests'].add(userId);

  try {
    if (!processor['voiceHandler']) {
      await processor['fail']('botRequest', request.id, 'Voice handler not available', {
        permanent: true,
        set: { result: { success: false, message: 'Voice handler not available' } },
      });
      logger.error(`❌ Voice handler not available for request ${request.id}`);
      return;
    }

    const result = await processor['voiceHandler'].testVoiceLineForUser(userId, voiceId);

    if (result.success) {
      await processor['finish']('botRequest', request.id, { set: { result } });
    } else {
      await processor['fail']('botRequest', request.id, result.message ?? 'Voice test failed', { permanent: true, set: { result } });
    }
  } finally {
    processor['processingVoiceTests'].delete(userId);
  }
}

/**
 * Searches the configured guild's members by username / nickname (needs the Server Members intent).
 * The result is read by the web API: `{ success, members: [{ id, username, avatar_url }] }`.
 */
async function handleMemberSearch(processor: QueueProcessor, request: BotRequest): Promise<void> {
  const { query, limit } = (request.data ?? {}) as { query?: string; limit?: number };
  const q = (query ?? '').trim();
  const settings = await getAnyDiscordSettings(processor['queueDb']);
  if (!settings?.guild_id) {
    await processor['fail']('botRequest', request.id, 'Guild ID not configured', {
      permanent: true, set: { result: { success: false, message: 'Guild ID not configured' } },
    });
    return;
  }
  const guild = await processor['client'].guilds.fetch(settings.guild_id);
  const found = q === '' ? [] : [...(await guild.members.search({ query: q, limit: Math.min(Math.max(limit ?? 10, 1), 25) })).values()];
  const members = found
    .filter((m) => !m.user.bot)
    .map((m) => ({ id: m.id, username: m.displayName, avatar_url: m.displayAvatarURL({ size: 64 }) }));
  await processor['finish']('botRequest', request.id, { set: { result: { success: true, members } } });
}

/**
 * Registry of request type handlers
 */
async function handleCommanderDM(processor: QueueProcessor, request: BotRequest): Promise<void> {
  const { matchId, discordUserId, team } = (request.data ?? {}) as { matchId: string; discordUserId: string; team: string };

  const match = await getMatch(processor['queueDb'], matchId);
  const game = match ? await getGameDisplay(pgDb, match.game_id) : undefined;

  if (match) {
    const embed = buildCommanderAssignedEmbed(match.name, game?.name ?? '', game?.color ?? undefined, team);
    await sendDM(processor['client'], discordUserId, embed);
  }

  await processor['finish']('botRequest', request.id);
}

const REQUEST_HANDLERS: Record<string, RequestHandler> = {
  'voice_channel_create': handleVoiceChannelCreate,
  'voice_channel_delete': handleVoiceChannelDelete,
  'voice_test': handleVoiceTest,
  'commander_dm': handleCommanderDM,
  'member_search': handleMemberSearch,
};

interface TournamentMessageData {
  message_id: string;
  channel_id: string;
  message_type: string;
}

/**
 * Fetches tournament messages from database
 */
async function fetchTournamentMessages(tournamentId: string): Promise<TournamentMessageData[]> {
  return await listAnnouncementMessages(pgDb, tournamentId);
}

/**
 * Updates embed to show signups closed
 */
function buildClosedSignupEmbed(existingEmbed: EmbedBuilder | null): EmbedBuilder {
  const updatedEmbed = existingEmbed ? EmbedBuilder.from(existingEmbed) : new EmbedBuilder();

  const existingFields = updatedEmbed.data.fields || [];
  const signupStatusFieldIndex = existingFields.findIndex(field => field.name === '📋 Signup Status');

  if (signupStatusFieldIndex === -1) {
    updatedEmbed.addFields([{
      name: '📋 Signup Status',
      value: '🔒 **Team signups are now closed**',
      inline: false
    }]);
    logger.debug(`📝 Added signup closure field to tournament embed`);
  } else {
    logger.debug(`📋 Signup status field already exists, not adding duplicate`);
  }

  return updatedEmbed;
}

/**
 * Recreates attachment for event image
 */
async function recreateAttachment(eventImageUrl: string | null | undefined, updatedEmbed: EmbedBuilder): Promise<AttachmentBuilder | undefined> {
  if (!eventImageUrl || !eventImageUrl.trim()) {
    return undefined;
  }

  try {
    const image = await loadImage(eventImageUrl);
    if (!image) {
      logger.warning(`⚠️ Tournament image not found for reattachment: ${eventImageUrl}`);
      return undefined;
    }

    const ext = imageExtension(image);
    const attachment = new AttachmentBuilder(image.buffer, {
      name: `tournament_image.${ext}`
    });

    updatedEmbed.setImage(`attachment://tournament_image.${ext}`);
    logger.debug(`📎 Recreated attachment for tournament image: ${eventImageUrl}`);

    return attachment;
  } catch (error) {
    logger.error(`❌ Error recreating attachment for ${eventImageUrl}:`, error);
    return undefined;
  }
}

export class QueueProcessor {
  private processingVoiceTests = new Set<string>(); // Track users currently processing voice tests
  private scorecardHandler: ScorecardHandler | null = null;
  private winnerVoteHandler: WinnerVoteHandler | null = null;
  private statsReportHandler: StatsReportHandler | null = null;
  private seriesUpdateHandler: SeriesUpdateHandler | null = null;
  private readonly workerId = makeWorkerId('discord-bot');
  private ticking = false;
  private lastAbandonReset = 0;
  private lastBotRequestCleanup = 0;
  private lastVoicePurge = 0;

  constructor(
    private client: Client,
    private settings: DiscordSettings | null,
    private announcementHandler: AnnouncementHandler | null,
    private reminderHandler: ReminderHandler | null,
    private eventHandler: EventHandler | null,
    private voiceHandler: VoiceHandler | null = null,
    private settingsManager: SettingsManager | null = null,
    /** Postgres connection used for the queue tables (injectable for tests). */
    private queueDb: Executor = pgDb
  ) {}

  setScorecardHandler(handler: ScorecardHandler) {
    this.scorecardHandler = handler;
  }

  setWinnerVoteHandler(handler: WinnerVoteHandler) {
    this.winnerVoteHandler = handler;
  }

  setStatsReportHandler(handler: StatsReportHandler) {
    this.statsReportHandler = handler;
  }

  setSeriesUpdateHandler(handler: SeriesUpdateHandler) {
    this.seriesUpdateHandler = handler;
  }

  // ─── Queue worker contract helpers (claim / complete / fail / release) ─────────────────────────

  private claim<N extends QueueName>(queue: N, limit = 5, where?: SQL): Promise<QueueRow<N>[]> {
    return claimJobs(this.queueDb, queue, { limit, workerId: this.workerId, where });
  }

  private finish(queue: QueueName, id: string, opts?: CompleteOptions) {
    return completeJob(this.queueDb, queue, id, opts);
  }

  private fail(queue: QueueName, id: string, error: unknown, opts?: FailOptions) {
    return failJob(this.queueDb, queue, id, error, opts);
  }

  private release(queue: QueueName, id: string, delayMs = 0) {
    return releaseJob(this.queueDb, queue, id, delayMs);
  }

  /** Remember the Discord message id on the job right after posting, so a retry never double-posts. */
  private async recordPosted(queue: ExternalResultQueue, id: string, messageId: unknown) {
    if (typeof messageId === 'string' && messageId) {
      await recordExternalResult(this.queueDb, queue, id, messageId);
    }
  }

  async processAnnouncementQueue() {
    if (!this.client.isReady()) return;

    try {
      // Scheduled announcements are only claimable once due (readiness condition in src/lib/queues/registry.ts).
      const announcements = await this.claim('announcement', 5);

      for (const announcement of announcements) {
        await this.processSingleAnnouncement(announcement);
      }
    } catch (error) {
      logger.error('❌ Error processing announcement queue:', error);
    }
  }

  /** Match (or tournament) data for a claimed announcement; undefined when it no longer exists. */
  private async fetchAnnouncementContext(queued: QueueRow<'announcement'>) {
    type Context = {
      name: string; description: string; game_id: string; max_participants: number; guild_id?: string;
      maps?: string[] | string; livestream_link?: string; event_image_url?: string; start_date?: string;
      rules?: 'competitive' | 'casual';
    };
    if (queued.announcement_type === 'tournament') {
      const t = await getTournamentAnnouncementContext(pgDb, queued.match_id);
      if (!t) return undefined;
      const settings = await getAnyDiscordSettings(pgDb);
      return {
        name: t.name, description: t.description ?? '', game_id: t.game_id, max_participants: t.max_participants ?? 0,
        event_image_url: t.event_image_url ?? undefined, start_date: t.start_time?.toISOString(), guild_id: settings?.guild_id, rules: 'casual',
      } as Context;
    }
    const m = await getMatch(this.queueDb, queued.match_id);
    if (!m) return undefined;
    return {
      name: m.name, description: m.description ?? '', game_id: m.game_id, max_participants: m.max_participants ?? 0, guild_id: m.guild_id ?? undefined,
      maps: mapIdsOf(m.maps), livestream_link: m.livestream_link ?? undefined, event_image_url: m.event_image_url ?? undefined,
      start_date: m.start_date.toISOString(), rules: (m.rules || 'casual') as 'competitive' | 'casual',
    };
  }

  private async processSingleAnnouncement(queued: QueueRow<'announcement'>) {
    const announcementId = queued.id;
    try {
      logger.debug(`🚀 Processing announcement ${announcementId} for match ${queued.match_id} (type: ${queued.announcement_type})`);

      if (alreadyPosted(queued)) {
        logger.debug(`⏭️ Announcement ${announcementId} was already posted (message ${queued.external_message_id}); completing`);
        await this.markAnnouncementAsCompleted(announcementId);
        return;
      }

      const context = await this.fetchAnnouncementContext(queued);
      if (!context) {
        await this.markAnnouncementAsFailed(announcementId, 'Match or tournament not found');
        return;
      }

      if (!this.announcementHandler) {
        await this.markAnnouncementAsFailed(announcementId, 'AnnouncementHandler not available');
        return;
      }

      const announcement = { ...context, announcement_id: announcementId, match_id: queued.match_id, announcement_type: queued.announcement_type ?? undefined, announcement_data: queued.announcement_data };
      const eventData = this.buildEventData(announcement);
      const result = await this.postAnnouncementByType(queued.announcement_type ?? undefined, eventData);

      if (result?.success) {
        await this.recordPosted('announcement', announcementId, result.mainMessage?.id ?? result.messageId);
        await this.handleSuccessfulAnnouncement(announcement, result, eventData);
      } else {
        await this.markAnnouncementAsFailed(announcementId, 'Failed to post announcement', true);
      }
    } catch (error) {
      logger.error(`❌ Error processing announcement ${announcementId}:`, error);
      await this.markAnnouncementAsFailed(
        announcementId,
        error instanceof Error ? error.message : 'Unknown error'
      );
    }
  }

  private buildEventData(announcement: any): Record<string, unknown> {
    const maps = this.parseAnnouncementMaps(announcement.maps);

    const eventData: Record<string, unknown> = {
      id: announcement.match_id,
      name: announcement.name,
      description: announcement.description || 'No description provided',
      game_id: announcement.game_id,
      type: announcement.rules || 'casual',
      maps: maps,
      max_participants: announcement.max_participants,
      guild_id: announcement.guild_id,
      livestream_link: announcement.livestream_link,
      event_image_url: announcement.event_image_url,
      start_date: announcement.start_date
    };

    this.addTimingInfoIfNeeded(eventData, announcement);

    return eventData;
  }

  private parseAnnouncementMaps(mapsJson: string[] | string | undefined): string[] {
    if (!mapsJson) return [];
    if (Array.isArray(mapsJson)) return mapsJson;

    try {
      return JSON.parse(mapsJson);
    } catch {
      return [];
    }
  }

  private addTimingInfoIfNeeded(eventData: Record<string, unknown>, announcement: any): void {
    if (announcement.announcement_type === 'timed' && announcement.announcement_data) {
      // announcement_data is jsonb: already an object
      eventData._timingInfo = announcement.announcement_data;
    }
  }

  private async postAnnouncementByType(announcementType: string | undefined, eventData: Record<string, unknown>): Promise<any> {
    if (announcementType === 'timed') {
      return await this.announcementHandler!.postTimedReminder(eventData as any);
    }

    if (announcementType === 'match_start') {
      return await this.announcementHandler!.postMatchStartAnnouncement(eventData as any);
    }

    return await this.announcementHandler!.postEventAnnouncement(eventData as any);
  }

  private async handleSuccessfulAnnouncement(announcement: any, result: any, eventData: Record<string, unknown>) {
    const shouldStoreMessage = result.mainMessage && announcement.announcement_type !== 'timed';

    if (shouldStoreMessage) {
      await this.storeDiscordMessageTracking(announcement, result, eventData);
    }

    await this.markAnnouncementAsCompleted(announcement.announcement_id);
  }

  private async storeDiscordMessageTracking(announcement: any, result: any, eventData: Record<string, unknown>) {
    try {
      const threadId = await this.createMapsThreadIfNeeded(result.mainMessage, eventData);
      const discordEventId = await this.createDiscordEventIfNeeded(eventData, result.mainMessage);

      await recordMessage(this.queueDb, {
        eventId: eventData.id as string, messageId: result.mainMessage.id, channelId: result.mainMessage.channelId,
        threadId, discordEventId, type: 'announcement',
      });
    } catch (error) {
      logger.error('❌ Error storing Discord message tracking:', error);
    }
  }

  private async createMapsThreadIfNeeded(mainMessage: any, eventData: Record<string, unknown>): Promise<string | null> {
    const maps = eventData.maps as string[];

    if (!maps || maps.length === 0) {
      return null;
    }

    const thread = await this.announcementHandler!.createMapsThread(
      mainMessage,
      eventData.name as string,
      eventData.game_id as string,
      maps,
      eventData.id as string
    );

    return thread?.id || null;
  }

  private async createDiscordEventIfNeeded(eventData: Record<string, unknown>, mainMessage: any): Promise<string | null> {
    const hasStartDate = eventData.start_date && typeof eventData.start_date === 'string';

    if (!hasStartDate || !this.eventHandler) {
      return null;
    }

    const maps = eventData.maps as string[];
    const rounds = maps?.length || 1;

    return await this.eventHandler.createDiscordEvent(eventData as any, mainMessage, rounds);
  }

  private async markAnnouncementAsCompleted(announcementId: string) {
    await this.finish('announcement', announcementId, { set: { posted_at: new Date() } });
  }

  private async markAnnouncementAsFailed(announcementId: string, errorMessage: string, permanent = false) {
    logger.error(`❌ ${errorMessage}`);
    await this.fail('announcement', announcementId, errorMessage, { permanent, set: { posted_at: new Date() } });
  }

  /**
   * Delete a Discord message
   */
  private async deleteDiscordMessage(messageId: string, channelId: string): Promise<void> {
    const channel = await this.client.channels.fetch(channelId);
    if (channel?.isTextBased() && 'messages' in channel) {
      await channel.messages.delete(messageId);
    }
  }

  /**
   * Delete a Discord thread
   */
  private async deleteDiscordThread(threadId: string): Promise<void> {
    try {
      const thread = await this.client.channels.fetch(threadId);
      if (thread?.isThread()) {
        await thread.delete();
      }
    } catch (error) {
      logger.warning(`⚠️ Could not delete thread ${threadId}:`, (error as Error)?.message);
    }
  }

  /**
   * Process a single match message record deletion
   */
  private async processMatchMessageDeletion(record: {
    message_id: string;
    channel_id: string;
    thread_id: string | null;
    discord_event_id: string | null;
    message_type: string;
  }): Promise<void> {
    try {
      // Delete the Discord message
      await this.deleteDiscordMessage(record.message_id, record.channel_id);

      // Delete thread if exists
      if (record.thread_id) {
        await this.deleteDiscordThread(record.thread_id);
      }

      // Delete Discord event if exists
      if (record.discord_event_id && this.eventHandler) {
        await this.eventHandler.deleteDiscordEvent(record.discord_event_id);
      }
    } catch (error) {
      logger.warning(`⚠️ Could not delete message ${record.message_id}:`, (error as Error)?.message);
    }
  }

  /**
   * Process deletion for a single match
   */
  private async processSingleDeletion(deletion: QueueRow<'deletion'>): Promise<void> {

    const matchId = deletion.match_id;

    // Get all Discord messages for this match
    const messages = await listAllMessages(this.queueDb, matchId);

    // Delete each message
    for (const record of messages) {
      await this.processMatchMessageDeletion(record);
    }

    // Clean up message tracking records
    await deleteMessages(this.queueDb, matchId);

    // Mark deletion as completed
    await this.finish('deletion', deletion.id);
  }

  async processDeletionQueue() {
    if (!this.client.isReady()) return;

    try {
      const deletions = await this.claim('deletion', 10);

      for (const deletion of deletions) {
        try {
          await this.processSingleDeletion(deletion);
        } catch (error) {
          logger.error(`❌ Error processing deletion ${deletion.id}:`, error);
          await this.fail('deletion', deletion.id, error);
        }
      }
    } catch (error) {
      logger.error('❌ Error processing deletion queue:', error);
    }
  }

  private async processSingleStatusUpdate(update: QueueRow<'statusUpdate'>): Promise<void> {
    let success = false;
    try {
      if (update.new_status === 'assign') {
        const isTournament = update.match_id.startsWith('tournament_');
        success = isTournament
          ? await this.updateTournamentMessagesForSignupClosure(update.match_id)
          : await this.updateMatchMessagesForSignupClosure(update.match_id);
      } else {
        success = true;
      }
    } catch (error) {
      logger.error(`❌ Error updating Discord messages for status ${update.new_status}:`, error);
    }

    if (success) {
      await this.finish('statusUpdate', update.id);
    } else {
      await this.fail('statusUpdate', update.id, 'Failed to update Discord messages');
    }
  }

  async processStatusUpdateQueue() {
    if (!this.client.isReady()) return;

    try {
      const updates = await this.claim('statusUpdate', 5);

      for (const update of updates) {
        try {
          await this.processSingleStatusUpdate(update);
        } catch (error) {
          logger.error(`❌ Error processing status update ${update.id}:`, error);
          await this.fail('statusUpdate', update.id, error);
        }
      }
    } catch (error) {
      logger.error('❌ Error processing status update queue:', error);
    }
  }

  private calcTimingInfo(startDate: string): { value: number; unit: 'minutes' | 'hours' | 'days' } {
    const diffMinutes = Math.round((new Date(startDate).getTime() - Date.now()) / 60000);
    if (diffMinutes > 90) return { value: Math.round(diffMinutes / 60), unit: 'hours' };
    return { value: diffMinutes, unit: 'minutes' };
  }


  private async processSingleReminder(reminder: QueueRow<'reminder'>): Promise<void> {
    if (alreadyPosted(reminder)) {
      await this.finish('reminder', reminder.id, { set: { sent_at: new Date() } });
      return;
    }

    if (!this.announcementHandler) {
      await this.fail('reminder', reminder.id, 'AnnouncementHandler not available', { set: { sent_at: new Date() } });
      return;
    }

    const matchRow = await getMatch(this.queueDb, reminder.match_id);
    if (!matchRow) throw new Error('Match not found');
    const matchData = {
      id: matchRow.id, name: matchRow.name, description: matchRow.description ?? '', game_id: matchRow.game_id,
      start_date: matchRow.start_date.toISOString(), status: matchRow.status, event_image_url: matchRow.event_image_url ?? undefined,
    };

    if (matchData.status === 'complete' || matchData.status === 'cancelled') {
      logger.debug(`⏭️ Skipping stale reminder for match ${matchData.name} (status: ${matchData.status})`);
      await this.finish('reminder', reminder.id, { set: { sent_at: new Date() } });
      return;
    }

    if (new Date(matchData.start_date) <= new Date()) {
      logger.debug(`⏭️ Skipping stale reminder for match ${matchData.name} (start time has passed)`);
      await this.finish('reminder', reminder.id, { set: { sent_at: new Date() } });
      return;
    }

    logger.debug(`📨 Sending reminder for match: ${matchData.name}`);
    const result = await this.announcementHandler.postTimedReminder({ ...matchData, _timingInfo: this.calcTimingInfo(matchData.start_date) });

    if (result) {
      logger.debug(`✅ Reminder sent successfully for match: ${matchData.name}`);
      await this.recordPosted('reminder', reminder.id, typeof result === 'object' ? result.messageId : undefined);
      await this.finish('reminder', reminder.id, { set: { sent_at: new Date() } });
    } else {
      logger.warning(`⚠️ Failed to send reminder for match: ${matchData.name}`);
      await this.fail('reminder', reminder.id, 'Failed to send reminder', { permanent: true, set: { sent_at: new Date() } });
    }
  }

  async processReminderQueue() {
    if (!this.client.isReady()) return;

    try {
      const reminders = await this.claim('reminder', 5); // only due ones (registry readiness condition)

      if (reminders.length === 0) { logger.debug('ℹ️ No reminders ready to send'); return; }
      logger.debug(`📬 Processing ${reminders.length} reminder(s)`);

      for (const reminder of reminders) {
        try {
          await this.processSingleReminder(reminder);
        } catch (error) {
          logger.error(`❌ Error processing reminder ${reminder.id}:`, error);
          await this.fail('reminder', reminder.id, error, { set: { sent_at: new Date() } });
        }
      }
    } catch (error) {
      logger.error('❌ Error processing reminder queue:', error);
    }
  }

  private async processSinglePlayerReminder(reminder: QueueRow<'playerReminder'>): Promise<void> {
    if (!this.reminderHandler) {
      await this.fail('playerReminder', reminder.id, 'ReminderHandler not available', { set: { sent_at: new Date() } });
      return;
    }

    const matchRow = await getMatch(this.queueDb, reminder.match_id);
    if (!matchRow) throw new Error('Match not found');
    const matchSettings = { player_notifications: matchRow.player_notifications, name: matchRow.name, status: matchRow.status, start_date: matchRow.start_date.toISOString() };

    const markCompleted = () => this.finish('playerReminder', reminder.id, { set: { sent_at: new Date() } });

    if (!matchSettings.player_notifications) { await markCompleted(); return; }
    if (matchSettings.status === 'complete' || matchSettings.status === 'cancelled') {
      logger.debug(`⏭️ Skipping stale player reminder for match ${matchSettings.name} (status: ${matchSettings.status})`);
      await markCompleted(); return;
    }
    if (new Date(matchSettings.start_date) <= new Date()) {
      logger.debug(`⏭️ Skipping stale player reminder for match ${matchSettings.name} (start time has passed)`);
      await markCompleted(); return;
    }

    const success = await this.reminderHandler.sendPlayerReminders(reminder.match_id);
    if (success) {
      await markCompleted();
    } else {
      // DM fan-out is not idempotent: never replay a partially delivered batch
      await this.fail('playerReminder', reminder.id, 'Failed to send player reminders', { permanent: true, set: { sent_at: new Date() } });
    }
  }

  async processPlayerReminderQueue() {
    if (!this.client.isReady()) return;

    try {
      const playerReminders = await this.claim('playerReminder', 5); // only due ones (registry readiness condition)

      for (const reminder of playerReminders) {
        try {
          await this.processSinglePlayerReminder(reminder);
        } catch (error) {
          logger.error(`❌ Error processing player reminder ${reminder.id}:`, error);
          await this.fail('playerReminder', reminder.id, error, { permanent: true, set: { sent_at: new Date() } });
        }
      }
    } catch (error) {
      logger.error('❌ Error processing player reminder queue:', error);
    }
  }

  /** Returns true when a request was claimed (the caller polls again soon: more may be waiting). */
  async processDiscordBotRequests(): Promise<boolean> {
    if (!this.client.isReady()) return false;

    try {
      if (Date.now() - this.lastBotRequestCleanup >= HOUSEKEEPING_INTERVAL_MS) {
        // Clean up old completed/failed requests older than 1 hour
        await purgeFinished(this.queueDb, 'botRequest', 60 * 60_000, 'updated_at');

        // Requests nobody is waiting for any more (older than 5 minutes) fail with an explanatory result
        await expireOldBotRequests(this.queueDb, 5 * 60_000);
        this.lastBotRequestCleanup = Date.now();
      }

      // Process bot requests
      const requests = await this.claim('botRequest', 5);

      for (const request of requests) {
        try {
          // Use registry to handle request types
          const handler = REQUEST_HANDLERS[request.type];

          if (handler) {
            await handler(this, request);
          } else {
            logger.warning(`⚠️ Unknown request type: ${request.type}`);
            await this.fail('botRequest', request.id, `Unknown request type: ${request.type}`, {
              permanent: true,
              set: { result: { success: false, message: `Unknown request type: ${request.type}` } },
            });
          }

        } catch (error) {
          logger.error(`❌ Error processing request ${request.id}:`, error);

          // Bot requests are RPC calls the web side stopped waiting for: fail, never replay
          await this.fail('botRequest', request.id, error, {
            permanent: true,
            set: { result: { success: false, message: error instanceof Error ? error.message : 'Unknown error' } },
          });
        }
      }
      return requests.length > 0;
    } catch (error) {
      logger.error('❌ Error processing Discord bot requests:', error);
      return false;
    }
  }

  async processScoreNotificationQueue() {
    if (!this.client.isReady()) return;

    try {
      const scoreNotifications = await this.claim('scoreNotification', 5);

      for (const notification of scoreNotifications) {
        try {
          if (alreadyPosted(notification)) {
            await this.finish('scoreNotification', notification.id, { set: { sent_at: new Date() } });
            continue;
          }

          if (!this.announcementHandler) {
            logger.error('❌ AnnouncementHandler not available');
            await this.fail('scoreNotification', notification.id, 'AnnouncementHandler not available', { set: { sent_at: new Date() } });
            continue;
          }

          // Get match name for the notification
          const matchName = await getMatchName(this.queueDb, notification.match_id);
          if (matchName === undefined) {
            throw new Error('Match not found');
          }
          const matchData = { name: matchName };

          // Build score notification data (winning_players is a jsonb array)
          const scoreData = {
            matchId: notification.match_id,
            matchName: matchData.name,
            gameId: notification.game_id,
            gameNumber: notification.game_number ?? 0,
            mapId: notification.map_id ?? '',
            winner: notification.winner as 'team1' | 'team2',
            winningTeamName: notification.winning_team_name ?? '',
            winningPlayers: notification.winning_players ?? []
          };

          // Post the score notification
          const result = await this.announcementHandler.postMapScoreNotification(scoreData);

          if (result && typeof result === 'object' && result.success) {
            await this.recordPosted('scoreNotification', notification.id, result.messageId);
            await this.finish('scoreNotification', notification.id, { set: { sent_at: new Date() } });

            logger.debug(`✅ Score notification sent for match ${notification.match_id}, game ${notification.game_number}`);
          } else {
            await this.fail('scoreNotification', notification.id, 'Failed to post score notification', { permanent: true });

            logger.error(`❌ Failed to post score notification for ${notification.id}`);
          }
        } catch (error) {
          logger.error(`❌ Error processing score notification ${notification.id}:`, error);
          await this.fail('scoreNotification', notification.id, error);
        }
      }
    } catch (error) {
      logger.error('❌ Error processing score notification queue:', error);
    }
  }

  /** Why a queued voice announcement is no longer worth playing (null = play it). The match must be in the phase the line belongs to. */
  private async voiceAnnouncementSkipReason(announcement: QueueRow<'voiceAnnouncement'>): Promise<string | null> {
    const match = await getMatch(this.queueDb, announcement.match_id);
    if (!match) return 'match no longer exists';
    // welcome / nextround are only meaningful while the match is being played; finish is queued once the match is complete
    const required = announcement.announcement_type === 'finish' ? 'complete' : 'battle';
    return match.status === required ? null : `match is "${match.status}", not "${required}"`;
  }

  private async processSingleVoiceAnnouncement(announcement: QueueRow<'voiceAnnouncement'>): Promise<void> {
    try {
      const skipReason = await this.voiceAnnouncementSkipReason(announcement);
      if (skipReason) {
        logger.debug(`⏭️ Skipping ${announcement.announcement_type} voice announcement for match ${announcement.match_id}: ${skipReason}`);
        await this.finish('voiceAnnouncement', announcement.id, { set: { completed_at: new Date(), last_error: `Skipped: ${skipReason}` } });
        return;
      }

      if (announcement.announcement_type === 'welcome') {
        const settings = await getAnyDiscordSettings();
        const delaySecs = settings?.match_start_delay_seconds ?? DEFAULT_MATCH_START_DELAY_SECONDS;
        const elapsedSecs = (Date.now() - announcement.created_at.getTime()) / 1000;
        if (elapsedSecs < delaySecs) {
          await this.release('voiceAnnouncement', announcement.id, Math.ceil(delaySecs - elapsedSecs) * 1000);
          logger.debug(`⏰ Welcome announcement for match ${announcement.match_id} delayed (${Math.ceil(delaySecs - elapsedSecs)}s remaining)`);
          return;
        }
      }

      if (!this.voiceHandler) {
        logger.error('❌ VoiceHandler not available');
        await this.fail('voiceAnnouncement', announcement.id, 'VoiceHandler not available', { set: { completed_at: new Date() } });
        return;
      }

      logger.debug(`🔊 Processing ${announcement.announcement_type} voice announcement for match ${announcement.match_id}${announcement.attempts > 1 ? ` (attempt ${announcement.attempts})` : ''}`);

      const firstTeam = (announcement.first_team ?? 'blue') as 'blue' | 'red';
      const result = await this.voiceHandler.playTeamAnnouncements(
        announcement.blue_team_voice_channel,
        announcement.red_team_voice_channel,
        announcement.announcement_type as 'welcome' | 'nextround' | 'finish',
        firstTeam,
        announcement.match_id
      );

      if (result.success) {
        await this.voiceHandler.updateFirstTeam(announcement.match_id, firstTeam);
        await this.finish('voiceAnnouncement', announcement.id, { set: { completed_at: new Date() } });
        logger.debug(`✅ Voice announcement completed for match ${announcement.match_id}: ${announcement.announcement_type}`);
      } else {
        await this.fail('voiceAnnouncement', announcement.id, result.message, { permanent: true, set: { completed_at: new Date() } });
        logger.error(`❌ Failed to play voice announcement for ${announcement.id}: ${result.message}`);
      }
    } catch (error) {
      logger.error(`❌ Error processing voice announcement ${announcement.id}:`, error);
      // Audio may have partially played: do not replay (a timeout / crash is retried by the abandoned-claim reset)
      await this.fail('voiceAnnouncement', announcement.id, error, { permanent: true, set: { completed_at: new Date() } });
    }
  }

  /** Returns true when an announcement was claimed (the caller polls again soon: more may be waiting). */
  async processVoiceAnnouncementQueue(): Promise<boolean> {
    if (!this.client.isReady()) return false;

    try {
      // Finished rows are kept for an hour, then removed
      if (Date.now() - this.lastVoicePurge >= HOUSEKEEPING_INTERVAL_MS) {
        await purgeFinished(this.queueDb, 'voiceAnnouncement', 60 * 60_000, 'updated_at');
        this.lastVoicePurge = Date.now();
      }

      // Timed-out claims (worker crashed / hung mid-playback) are reset by resetAbandonedClaims in processAllQueues.
      // One at a time: playback is slow and a claim held while earlier ones play could time out and be reset.
      const voiceAnnouncements = await this.claim('voiceAnnouncement', 1);

      for (const announcement of voiceAnnouncements) {
        await this.processSingleVoiceAnnouncement(announcement);
      }
      return voiceAnnouncements.length > 0;
    } catch (error) {
      logger.error('❌ Error processing voice announcement queue:', error);
      return false;
    }
  }

  private async processSingleMapCode(mapCodeRequest: QueueRow<'mapCode'>): Promise<void> {
    if (!this.reminderHandler) {
      await this.fail('mapCode', mapCodeRequest.id, 'ReminderHandler not available');
      return;
    }

    logger.debug(`📱 Processing map code PMs for match ${mapCodeRequest.match_id}, map: ${mapCodeRequest.map_name}`);
    const result = await this.reminderHandler.sendMapCodePMs(mapCodeRequest.match_id, mapCodeRequest.map_name ?? '', mapCodeRequest.map_code ?? '');

    if (result) {
      await this.finish('mapCode', mapCodeRequest.id);
      logger.debug(`✅ Map code PMs sent for match ${mapCodeRequest.match_id}, map: ${mapCodeRequest.map_name}`);
    } else {
      // DM fan-out is not idempotent: never replay a partially delivered batch
      await this.fail('mapCode', mapCodeRequest.id, 'Failed to send map code PMs', { permanent: true });
      logger.error(`❌ Failed to send map code PMs for ${mapCodeRequest.id}`);
    }
  }

  async processMapCodeQueue() {
    if (!this.client.isReady()) return;

    try {
      const mapCodes = await this.claim('mapCode', 5);

      for (const mapCodeRequest of mapCodes) {
        try {
          await this.processSingleMapCode(mapCodeRequest);
        } catch (error) {
          logger.error(`❌ Error processing map code request ${mapCodeRequest.id}:`, error);
          await this.fail('mapCode', mapCodeRequest.id, error, { permanent: true });
        }
      }
    } catch (error) {
      logger.error('❌ Error processing map code queue:', error);
    }
  }

  async processMatchWinnerNotificationQueue() {
    if (!this.client.isReady()) return;

    try {
      // A regular match's winner post is only claimable once every map result has been posted (or after 30 minutes): the
      // gate is the queue's readiness condition (src/lib/queues/registry.ts), so waiting rows are never claimed and released.
      const winnerNotifications = await this.claim('matchWinner', 5);

      for (const notification of winnerNotifications) {
        try {
          if (alreadyPosted(notification)) {
            await this.finish('matchWinner', notification.id, { set: { sent_at: new Date() } });
            continue;
          }

          if (!this.announcementHandler) {
            logger.error('❌ AnnouncementHandler not available');
            await this.fail('matchWinner', notification.id, 'AnnouncementHandler not available', { set: { sent_at: new Date() } });
            continue;
          }

          const winningPlayers = notification.winning_players ?? [];
          const matchName = notification.match_name ?? '';
          const winningTeamName = notification.winning_team_name ?? '';

          let result;

          // Check if this is a tournament winner notification (winner field = 'tournament')
          if (notification.winner === 'tournament') {
            // Build tournament winner notification data
            const tournamentData = {
              tournamentId: notification.match_id, // We stored tournament ID in match_id
              tournamentName: matchName.replace('🏆 ', ''), // Remove trophy emoji
              gameId: notification.game_id ?? '',
              winner: notification.match_id, // Tournament ID
              winningTeamName,
              winningPlayers: winningPlayers,
              format: (notification.team2_score === 1 ? 'double-elimination' : 'single-elimination') as 'double-elimination' | 'single-elimination', // Decoded from team2_score
              totalParticipants: notification.team1_score ?? 0 // Stored in team1_score
            };

            logger.debug(`🏆 Sending tournament winner notification for ${tournamentData.tournamentName}`);

            // Post the tournament winner notification (no delay needed for tournaments)
            result = await this.announcementHandler.postTournamentWinnerNotification(tournamentData);
          } else {
            // Build regular match winner notification data
            const winnerData = {
              matchId: notification.match_id,
              matchName,
              gameId: notification.game_id ?? '',
              winner: notification.winner as 'team1' | 'team2' | 'tie',
              winningTeamName,
              winningPlayers: winningPlayers,
              team1Score: notification.team1_score ?? 0,
              team2Score: notification.team2_score ?? 0,
              totalMaps: notification.total_maps ?? 0
            };

            // Give the last map winner embed a head start. This must not sleep: the queue tick is shared, so a sleep here
            // held up every other queue (voice channel creation included). Hand the claim back until the delay has passed.
            const remainingMs = WINNER_NOTIFICATION_DELAY_MS - (Date.now() - notification.created_at.getTime());
            if (remainingMs > 0) {
              logger.debug(`⏱️ Delaying match winner notification for ${matchName} by ${Math.ceil(remainingMs / 1000)}s`);
              await this.release('matchWinner', notification.id, remainingMs);
              continue;
            }

            // Post the match winner notification
            result = await this.announcementHandler.postMatchWinnerNotification(winnerData);
          }

          if (result && typeof result === 'object' && result.success) {
            await this.recordPosted('matchWinner', notification.id, result.messageId);
            await this.finish('matchWinner', notification.id, { set: { sent_at: new Date() } });

            logger.debug(`🏆 Match winner notification sent: ${notification.winning_team_name} wins ${notification.match_name}`);
          } else {
            await this.fail('matchWinner', notification.id, 'Failed to post match winner notification', { permanent: true });

            logger.error(`❌ Failed to post match winner notification for ${notification.id}`);
          }
        } catch (error) {
          logger.error(`❌ Error processing match winner notification ${notification.id}:`, error);
          await this.fail('matchWinner', notification.id, error, { set: { sent_at: new Date() } });
        }
      }
    } catch (error) {
      logger.error('❌ Error processing match winner notification queue:', error);
    }
  }

  private updateEmbedTimeFields(embed: EmbedBuilder, startDate: string): void {
    const startTime = new Date(startDate);
    const unixTimestamp = Math.floor(startTime.getTime() / 1000);

    const fields = embed.data.fields || [];
    const timeIdx = fields.findIndex(f => f.name === '🕐 Match Time');
    const countdownIdx = fields.findIndex(f => f.name === '⏰ Countdown');

    const timeField = { name: '🕐 Match Time', value: `<t:${unixTimestamp}:F>`, inline: true };
    const countdownField = { name: '⏰ Countdown', value: `<t:${unixTimestamp}:R>`, inline: true };

    if (timeIdx !== -1) {
      fields[timeIdx] = timeField;
    }
    if (countdownIdx !== -1) {
      fields[countdownIdx] = countdownField;
    }
    if (timeIdx === -1 && countdownIdx === -1) {
      embed.addFields(timeField, countdownField);
    }
  }

  private async updateEmbedMapsField(
    embed: EmbedBuilder,
    storedMaps: string[] | null
  ): Promise<{ maps: string[]; changed: boolean }> {
    const maps: string[] = storedMaps ?? [];

    const fields = embed.data.fields || [];
    const mapsIdx = fields.findIndex(f => f.name === '🗺️ Maps');

    if (maps.length > 0) {
      const mapNames: string[] = [];
      for (const mapId of maps) {
        const baseMapId = cleanMapId(mapId);
        mapNames.push((await getMapNameById(pgDb, baseMapId)) ?? baseMapId);
      }

      const mapsValue = mapNames.map(n => `**${n}**`).join('\n');
      const existingMapsValue = mapsIdx !== -1 ? fields[mapsIdx].value : null;
      const changed = existingMapsValue !== mapsValue;

      if (mapsIdx !== -1) {
        fields[mapsIdx] = { name: '🗺️ Maps', value: mapsValue, inline: false };
      } else {
        embed.addFields({ name: '🗺️ Maps', value: mapsValue, inline: false });
      }
      return { maps, changed };
    } 
      let changed = false;
      if (mapsIdx !== -1) {
        fields.splice(mapsIdx, 1);
        changed = true;
      }
      return { maps, changed };
    
  }

  private async updateMatchScheduledEvent(
    matchId: string,
    matchData: MatchEditData,
    messageRecord: MatchMessageRecord
  ): Promise<void> {
    if (!messageRecord.discord_event_id || !matchData.start_date || !this.settings?.guild_id) return;

    try {
      const guild = await this.client.guilds.fetch(this.settings.guild_id);
      const scheduledEvent = await guild.scheduledEvents.fetch(messageRecord.discord_event_id);
      if (scheduledEvent) {
        const startTime = new Date(matchData.start_date);
        const durationMinutes = (this.settings?.event_duration_minutes || 45);
        const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);

        await scheduledEvent.edit({
          name: matchData.name,
          scheduledStartTime: startTime,
          scheduledEndTime: endTime
        });
        logger.debug(`✅ Updated Discord scheduled event for match ${matchId}`);
      }
    } catch (eventError) {
      logger.warning(`⚠️ Could not update Discord scheduled event for match ${matchId}:`, (eventError as Error)?.message);
    }
  }

  private async updateMatchAnnouncementEmbed(
    matchId: string,
    matchData: MatchEditData,
    messageRecord: MatchMessageRecord
  ): Promise<void> {
    try {
      const channel = await this.fetchTextChannel(messageRecord.channel_id);
      if (!channel) return;

      const message = await channel.messages.fetch(messageRecord.message_id);
      if (!message || message.embeds.length === 0) return;

      const existingEmbed = EmbedBuilder.from(message.embeds[0]);

      existingEmbed.setTitle(capTitle(matchData.name));
      if (matchData.description) {
        existingEmbed.setDescription(matchData.description);
      }

      if (matchData.start_date) {
        this.updateEmbedTimeFields(existingEmbed, matchData.start_date);
      }

      const { maps, changed: mapsChanged } = await this.updateEmbedMapsField(existingEmbed, matchData.maps);

      const attachment = await this.createEventAttachment(matchData.event_image_url ?? undefined, existingEmbed);

      await message.edit({
        content: null,
        embeds: [existingEmbed],
        components: message.components,
        files: attachment ? [attachment] : []
      });

      logger.debug(`✅ Updated Discord embed for match ${matchId}`);

      if (mapsChanged) {
        if (messageRecord.thread_id) {
          await this.deleteDiscordThread(messageRecord.thread_id);
        }

        let newThreadId: string | null = null;
        if (maps.length > 0 && this.announcementHandler) {
          const newThread = await this.announcementHandler.createMapsThread(
            message,
            matchData.name,
            matchData.game_id,
            maps,
            matchId
          );
          newThreadId = newThread?.id ?? null;
        }

        await setAnnouncementThread(this.queueDb, matchId, newThreadId);
      }
    } catch (embedError) {
      logger.error(`❌ Error updating embed for match ${matchId}:`, embedError);
    }
  }

  private async processSingleMatchEdit(edit: QueueRow<'matchEdit'>): Promise<void> {
    const matchId = edit.match_id;

    const match = await getMatch(this.queueDb, matchId);
    if (!match) {
      throw new Error(`Match ${matchId} not found`);
    }
    const matchData: MatchEditData = {
      id: match.id, name: match.name, description: match.description ?? '', game_id: match.game_id, rules: match.rules ?? '',
      maps: mapIdsOf(match.maps), livestream_link: match.livestream_link, start_date: match.start_date.toISOString(),
      event_image_url: match.event_image_url,
    };

    const messageRecord: MatchMessageRecord | undefined = await getAnnouncementMessage(this.queueDb, matchId);

    if (messageRecord) {
      await this.updateMatchAnnouncementEmbed(matchId, matchData, messageRecord);
      await this.updateMatchScheduledEvent(matchId, matchData, messageRecord);
    }

    await this.finish('matchEdit', edit.id);
  }

  async processMatchEditQueue() {
    if (!this.client.isReady()) return;

    try {
      const edits = await this.claim('matchEdit', 5);

      for (const edit of edits) {
        try {
          await this.processSingleMatchEdit(edit);
        } catch (error) {
          logger.error(`❌ Error processing match edit ${edit.id}:`, error);
          await this.fail('matchEdit', edit.id, error);
        }
      }
    } catch (error) {
      logger.error('❌ Error processing match edit queue:', error);
    }
  }

  /**
   * One pass over every queue. A pass never starts while the previous one is still running (no overlapping ticks),
   * and claims left behind by a crashed worker are reset first.
   */
  /** Returns true when at least one queue had claimable work (the caller polls again soon: there may be more). */
  async processAllQueues(): Promise<boolean> {
    if (this.ticking) {
      logger.debug('⏭️ Queue tick skipped: previous tick still running');
      return false;
    }
    this.ticking = true;
    try {
      if (Date.now() - this.lastAbandonReset >= HOUSEKEEPING_INTERVAL_MS) {
        try {
          await resetAbandonedClaims(this.queueDb);
          this.lastAbandonReset = Date.now();
        } catch (error) {
          logger.error('❌ Error resetting abandoned queue claims:', error);
        }
      }

      // One statement finds the queues with claimable rows; the empty ones are skipped entirely. If the probe fails, every
      // queue is tried as before.
      let ready: Set<QueueName>;
      try {
        ready = await readyQueues(this.queueDb, MAIN_TICK_QUEUES);
      } catch (error) {
        logger.error('❌ Error probing queues for work:', error);
        ready = new Set(MAIN_TICK_QUEUES);
      }
      if (ready.size === 0) return false;
      const run = (queue: QueueName, fn: () => Promise<void>): Promise<void> => (ready.has(queue) ? fn() : Promise.resolve());

      await Promise.all([
        run('announcement', () => this.processAnnouncementQueue()),
        run('deletion', () => this.processDeletionQueue()),
        run('statusUpdate', () => this.processStatusUpdateQueue()),
        run('reminder', () => this.processReminderQueue()),
        run('playerReminder', () => this.processPlayerReminderQueue()),
        run('scoreNotification', () => this.processScoreNotificationQueue()),
        // Voice playback is NOT part of this tick: it takes seconds to minutes per announcement and would hold up every
        // other queue. It runs on its own loop (processVoiceAnnouncementQueue, scheduled by the bot).
        run('matchWinner', () => this.processMatchWinnerNotificationQueue()),
        // Bot requests (voice channel creation, member search) run on their own loop (processDiscordBotRequests,
        // scheduled by the bot): a match start waits on them, so no other queue may hold them up.
        run('matchEdit', () => this.processMatchEditQueue()),
        run('healthAlert', () => this.processHealthAlertQueue()),
        run('seriesUpdate', () => this.processSeriesUpdateQueue()),
        run('statsReport', () => this.processStatsReportQueue()),
        // Must run in order: map code → winner vote → scorecard
        run('mapCode', () => this.processMapCodeQueue())
          .then(() => run('winnerVote', () => this.processWinnerVoteQueue()))
          .then(() => run('scorecardPrompt', () => this.processScorecardPromptQueue())),
      ]);
      return true;
    } finally {
      this.ticking = false;
    }
  }

  async processStatsReportQueue() {
    if (!this.client.isReady() || !this.statsReportHandler) return;

    try {
      const pending = await this.claim('statsReport', 3);

      for (const item of pending) {
        try {
          await this.statsReportHandler.processMatch(item.match_id);
          await this.finish('statsReport', item.id);
        } catch (err) {
          logger.error(`Error processing stats report queue item ${item.id}:`, err);
          await this.fail('statsReport', item.id, err);
        }
      }
    } catch (error) {
      logger.error('❌ Error processing stats report queue:', error);
    }
  }

  async processHealthAlertQueue() {
    if (!this.client.isReady() || !this.announcementHandler) return;

    try {
      const pending = await this.claim('healthAlert', 5);

      for (const item of pending) {
        try {
          if (alreadyPosted(item)) {
            await this.finish('healthAlert', item.id, { set: { posted_at: new Date() } });
            continue;
          }

          const messageId = await this.announcementHandler.postHealthAlert({
            severity: item.severity as 'critical' | 'warning',
            title: item.title,
            description: item.description ?? item.title,
          });
          await this.recordPosted('healthAlert', item.id, messageId);

          await this.finish('healthAlert', item.id, { set: { posted_at: new Date() } });
        } catch (err) {
          logger.error(`Error processing health alert queue item ${item.id}:`, err);
          await this.fail('healthAlert', item.id, err);
        }
      }
    } catch (error) {
      logger.error('❌ Error processing health alert queue:', error);
    }
  }

  /** Series posts (registration open, weekly schedule, standings, playoffs seeded, champion). */
  async processSeriesUpdateQueue() {
    if (!this.client.isReady() || !this.seriesUpdateHandler) return;

    try {
      const pending = await this.claim('seriesUpdate', 5);

      for (const item of pending) {
        try {
          if (alreadyPosted(item)) {
            await this.finish('seriesUpdate', item.id);
            continue;
          }

          const result = await this.seriesUpdateHandler.post(item);
          await this.recordPosted('seriesUpdate', item.id, result.messageId);
          await this.finish('seriesUpdate', item.id);
        } catch (err) {
          logger.error(`Error processing series update queue item ${item.id}:`, err);
          await this.fail('seriesUpdate', item.id, err);
        }
      }
    } catch (error) {
      logger.error('❌ Error processing series update queue:', error);
    }
  }

  async processScorecardPromptQueue() {
    if (!this.client.isReady() || !this.scorecardHandler) return;

    try {
      const pending = await this.claim('scorecardPrompt', 5);

      for (const item of pending) {
        try {
          if (alreadyPosted(item)) {
            await this.finish('scorecardPrompt', item.id, { status: 'sent' });
            continue;
          }
          const sent = await this.scorecardHandler.sendScorecardPrompts(
            item.match_id,
            item.match_game_id,
            item.map_name || ''
          );
          if (!sent) {
            logger.debug(`No scorecard prompts sent for match ${item.match_id} (no eligible commanders)`);
          }
          await this.finish('scorecardPrompt', item.id, { status: 'sent' });
        } catch (err) {
          logger.error(`Error processing scorecard prompt queue item ${item.id}:`, err);
          // DM fan-out is not idempotent: never replay a partially delivered batch
          await this.fail('scorecardPrompt', item.id, err, { permanent: true });
        }
      }
    } catch (error) {
      logger.error('❌ Error processing scorecard prompt queue:', error);
    }
  }

  async processWinnerVoteQueue() {
    if (!this.client.isReady() || !this.winnerVoteHandler) return;

    try {
      const pending = await this.claim('winnerVote', 5);

      for (const item of pending) {
        try {
          if (alreadyPosted(item)) {
            await this.finish('winnerVote', item.id, { status: 'sent' });
            continue;
          }
          const sent = await this.winnerVoteHandler.sendWinnerVotePrompts(
            item.match_id,
            item.match_game_id,
            item.map_name || ''
          );
          if (sent) {
            await this.finish('winnerVote', item.id, { status: 'sent' });
          } else {
            logger.debug(`No winner vote prompts sent for match ${item.match_id} (no eligible commanders)`);
            await this.fail('winnerVote', item.id, 'No winner vote prompts sent (no eligible commanders)', { permanent: true });
          }
        } catch (err) {
          logger.error(`Error processing winner vote queue item ${item.id}:`, err);
          // DM fan-out is not idempotent: never replay a partially delivered batch
          await this.fail('winnerVote', item.id, err, { permanent: true });
        }
      }
    } catch (error) {
      logger.error('❌ Error processing winner vote queue:', error);
    }
  }

  private async updateMatchMessagesForSignupClosure(matchId: string): Promise<boolean> {
    if (!this.client.isReady()) {
      return false;
    }

    try {
      const matchData = await this.fetchMatchImageData(matchId);
      const messages = await this.fetchMatchAnnouncementMessages(matchId);

      if (messages.length === 0) {
        return true; // Not an error if no messages exist
      }

      const successCount = await this.updateMessagesForClosure(messages, matchData?.event_image_url);

      if (successCount === 0) {
        logger.error(`❌ Failed to update any Discord messages for match ${matchId}`);
        return false;
      }

      return true;
    } catch (error) {
      logger.error(`❌ Error updating Discord messages for signup closure:`, error);
      return false;
    }
  }

  private async fetchMatchImageData(matchId: string): Promise<{ event_image_url?: string } | undefined> {
    const match = await getMatch(this.queueDb, matchId);
    return match ? { event_image_url: match.event_image_url ?? undefined } : undefined;
  }

  private async fetchMatchAnnouncementMessages(matchId: string): Promise<Array<{ message_id: string; channel_id: string; message_type: string }>> {
    return await listAnnouncementMessages(this.queueDb, matchId);
  }

  private async updateMessagesForClosure(
    messages: Array<{ message_id: string; channel_id: string; message_type: string }>,
    eventImageUrl?: string
  ): Promise<number> {
    let successCount = 0;

    for (const messageRecord of messages) {
      try {
        const channel = await this.fetchTextChannel(messageRecord.channel_id);
        if (!channel) continue;

        const message = await channel.messages.fetch(messageRecord.message_id);
        if (!message) {
          logger.warning(`⚠️ Message ${messageRecord.message_id} not found in channel ${messageRecord.channel_id}`);
          continue;
        }

        const updatedEmbed = this.createClosedSignupEmbed(message);
        const attachment = await this.createEventAttachment(eventImageUrl, updatedEmbed);

        await message.edit({
          content: null,
          embeds: [updatedEmbed],
          components: [],
          files: attachment ? [attachment] : []
        });

        successCount++;
      } catch (error) {
        logger.error(`❌ Failed to update Discord message ${messageRecord.message_id}:`, error);
      }
    }

    return successCount;
  }

  private async fetchTextChannel(channelId: string) {
    const channel = await this.client.channels.fetch(channelId);

    if (!channel?.isTextBased() || !('messages' in channel)) {
      logger.warning(`⚠️ Channel ${channelId} is not a text channel`);
      return null;
    }

    return channel;
  }

  private createClosedSignupEmbed(message: Message): EmbedBuilder {
    const updatedEmbed = message.embeds[0] ?
      EmbedBuilder.from(message.embeds[0]) : new EmbedBuilder();

    const existingFields = updatedEmbed.data.fields || [];
    const signupStatusFieldIndex = existingFields.findIndex(field => field.name === '📋 Signup Status');

    if (signupStatusFieldIndex === -1) {
      updatedEmbed.addFields([{
        name: '📋 Signup Status',
        value: '🔒 **Signups are now closed**',
        inline: false
      }]);
    }

    return updatedEmbed;
  }

  private async createEventAttachment(eventImageUrl: string | undefined, embed: EmbedBuilder): Promise<AttachmentBuilder | undefined> {
    if (!eventImageUrl || !eventImageUrl.trim()) {
      return undefined;
    }

    try {
      const image = await loadImage(eventImageUrl);
      if (image) {
        const fileName = `event_image.${imageExtension(image)}`;
        embed.setImage(`attachment://${fileName}`);
        return new AttachmentBuilder(image.buffer, { name: fileName });
      }
      logger.warning(`⚠️ Event image not found for reattachment: ${eventImageUrl}`);
    } catch (error) {
      logger.error(`❌ Error recreating attachment for ${eventImageUrl}:`, error);
    }

    return undefined;
  }

  private async updateTournamentMessagesForSignupClosure(tournamentId: string): Promise<boolean> {
    if (!this.client.isReady()) {
      return false;
    }

    try {
      logger.debug(`🔄 Updating tournament messages for signup closure: ${tournamentId}`);

      const tournamentData = await this.fetchTournamentImageData(tournamentId);
      const messages = await fetchTournamentMessages(tournamentId);

      logger.debug(`📝 Found ${messages.length} tournament messages to update`);

      if (messages.length === 0) {
        return true; // Not an error if no messages exist
      }

      const successCount = await this.updateTournamentMessagesBatch(messages, tournamentData);

      return this.evaluateUpdateSuccess(successCount, messages.length, tournamentId);
    } catch (error) {
      logger.error(`❌ Error updating Discord tournament messages for signup closure:`, error);
      return false;
    }
  }

  private async fetchTournamentImageData(tournamentId: string) {
    return await getTournamentEventImage(pgDb, tournamentId);
  }

  private async updateTournamentMessagesBatch(messages: any[], tournamentData: any): Promise<number> {
    let successCount = 0;

    for (const messageRecord of messages) {
      const success = await this.updateSingleTournamentMessage(messageRecord, tournamentData);
      if (success) {
        successCount++;
      }
    }

    return successCount;
  }

  private async updateSingleTournamentMessage(messageRecord: any, tournamentData: any): Promise<boolean> {
    try {
      const message = await this.fetchTournamentDiscordMessage(messageRecord);
      if (!message) {
        return false;
      }

      logger.debug(`🔄 Updating tournament message ${messageRecord.message_id}`);

      const updatedEmbed = this.buildUpdatedTournamentEmbed(message);
      const attachment = await recreateAttachment(tournamentData?.event_image_url, updatedEmbed);

      await this.editTournamentMessage(message, updatedEmbed, attachment);

      logger.debug(`✅ Successfully updated tournament message ${messageRecord.message_id}`);
      return true;
    } catch (error) {
      logger.error(`❌ Failed to update Discord tournament message ${messageRecord.message_id}:`, error);
      return false;
    }
  }

  private async fetchTournamentDiscordMessage(messageRecord: any) {
    const channel = await this.client.channels.fetch(messageRecord.channel_id);

    if (!channel?.isTextBased() || !('messages' in channel)) {
      logger.warning(`⚠️ Channel ${messageRecord.channel_id} is not a text channel`);
      return null;
    }

    const message = await channel.messages.fetch(messageRecord.message_id);

    if (!message) {
      logger.warning(`⚠️ Message ${messageRecord.message_id} not found in channel ${messageRecord.channel_id}`);
      return null;
    }

    return message;
  }

  private buildUpdatedTournamentEmbed(message: any): EmbedBuilder {
    const existingEmbed = message.embeds[0] ? EmbedBuilder.from(message.embeds[0]) : null;
    return buildClosedSignupEmbed(existingEmbed);
  }

  private async editTournamentMessage(message: any, updatedEmbed: EmbedBuilder, attachment: any) {
    const editOptions: Record<string, unknown> = {
      content: null,
      embeds: [updatedEmbed],
      components: [],
      files: attachment ? [attachment] : []
    };

    logger.debug(`🔄 Editing tournament message with ${attachment ? 'attachment' : 'no attachment'}`);

    await message.edit(editOptions);
  }

  private evaluateUpdateSuccess(successCount: number, totalCount: number, tournamentId: string): boolean {
    if (successCount === 0) {
      logger.error(`❌ Failed to update any Discord messages for tournament ${tournamentId}`);
      return false;
    }

    logger.debug(`✅ Successfully updated ${successCount}/${totalCount} tournament messages for ${tournamentId}`);
    return true;
  }

  updateSettings(settings: DiscordSettings | null) {
    this.settings = settings;
  }

  updateVoiceHandler(voiceHandler: VoiceHandler | null) {
    this.voiceHandler = voiceHandler;
  }
}
