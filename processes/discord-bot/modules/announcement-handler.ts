import fs from 'fs';
import path from 'path';
import type {
  Client,
  Message,
  ThreadChannel
} from 'discord.js';
import {
  EmbedBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ActionRowBuilder,
  ButtonStyle
} from 'discord.js';
import type { DiscordSettings, DiscordChannel } from '../../../shared/types';
import { logger } from '../../../src/lib/logger/server';
import {
  fetchMatchStartData,
  buildMapListField,
  fetchTeamAssignments,
  fetchMatchTeamRows,
  buildTeamFieldValue,
  getMatchLink,
  attachEventImage,
  getImageAttachmentName,
  chunkLinesForFields,
  resolveWinnerDisplayName,
  isTwoSidedResult,
  MAX_FIELD_PER_TEAM_COUNT,
  DISCORD_MAX_FIELDS
} from './announcement-helpers';
import type { WinnerKind } from './announcement-helpers';
import { safePublicPath, capTitle, embedMessage, getChannelsForNotificationType, sendToChannels, type EmbedMessage } from './utils';
import { EMBED_COLORS, parseHexColor } from './embed-colors';
import { loadImage, imageExtension } from '../utils/image-source';
import { cleanMapId } from '../../../src/lib/utils/map-utils';
import { db as pgDb } from '../../../lib/db';
import { findMapByIdOrName, findMapByIdPattern, getGameDisplay, getMode } from '../../../src/lib/games';
import { getAnnouncementMessage } from '../../../src/lib/discord-messages';
import { getMapNotes, getMatch, listMatchGameStatuses } from '../../../src/lib/matches';
import { findSeriesForMatch } from '../../../src/lib/series';
import type { EventAnnouncementData } from '../../../shared/discord-announcements';

/** A timed reminder post (`_timingInfo` is how long before the start it goes out). */
export interface TimedReminderData {
  id: string;
  name: string;
  description: string;
  game_id: string;
  game_name?: string;
  start_date: string;
  event_image_url?: string;
  _timingInfo: { value: number; unit: 'minutes' | 'hours' | 'days' };
}

export class AnnouncementHandler {
  constructor(
    private client: Client,
    private settings: DiscordSettings | null
  ) {}

  /**
   * Get mention text based on settings
   */
  private getMentionText(): string {
    if (this.settings?.mention_everyone) {
      return '@everyone';
    }
    if (this.settings?.announcement_role_id) {
      return `<@&${this.settings.announcement_role_id}>`;
    }
    return '';
  }

  /**
   * Create signup button component
   */
  private createSignupButton(eventId: string): ActionRowBuilder<ButtonBuilder> {
    const signupButton = new ButtonBuilder()
      .setCustomId(`signup_${eventId}`)
      .setLabel('🎮 Sign Up')
      .setStyle(ButtonStyle.Primary);

    return new ActionRowBuilder<ButtonBuilder>()
      .addComponents(signupButton);
  }

  /**
   * Prepare announcement message options
   */
  private prepareAnnouncementMessageOptions(
    embed: EmbedBuilder,
    row: ActionRowBuilder<ButtonBuilder>,
    attachment: AttachmentBuilder | undefined,
    mentionText: string
  ): EmbedMessage {
    return embedMessage(embed, { content: mentionText, components: [row], attachment });
  }

  /**
   * Send announcement to all configured channels
   */
  private async sendAnnouncementToChannels(
    announcementChannels: DiscordChannel[],
    messageOptions: EmbedMessage
  ): Promise<{ successCount: number; mainMessage: Message | null }> {
    const { successCount, messages } = await sendToChannels(this.client, announcementChannels, messageOptions, 'announcement');
    return { successCount, mainMessage: messages[0] ?? null };
  }

  async postEventAnnouncement(eventData: EventAnnouncementData) {
    if (!this.client.isReady()) {
      logger.warning('Bot not ready');
      return false;
    }

    const announcementChannels = await getChannelsForNotificationType('announcements');

    if (announcementChannels.length === 0) {
      logger.warning('No channels configured for announcements');
      return false;
    }

    try {
      // Check if this is a tournament match
      const matchData = await getMatch(pgDb, eventData.id);
      const isTournamentMatch = !!matchData?.tournament_id;
      // Series matches have their rosters preset from the entrants, so nobody signs up for them either.
      const isSeriesMatch = !isTournamentMatch && (await findSeriesForMatch(pgDb, eventData.id)).length > 0;

      const { embed, attachment } = await this.createEventEmbedWithAttachment(
        eventData.name,
        eventData.description,
        eventData.game_id,
        eventData.type,
        eventData.maps || [],
        eventData.max_participants,
        eventData.livestream_link,
        eventData.event_image_url,
        eventData.start_date,
        eventData.id,
        isTournamentMatch,
        isSeriesMatch
      );

      // Only add signup button for matches with open signups (not tournament or series matches)
      const mentionText = this.getMentionText();
      let messageOptions: EmbedMessage;
      if (isTournamentMatch || isSeriesMatch) {
        // No signup button: participants are assigned from the bracket / series roster
        messageOptions = embedMessage(embed, { content: mentionText, components: [], attachment });
      } else {
        const row = this.createSignupButton(eventData.id);
        messageOptions = this.prepareAnnouncementMessageOptions(embed, row, attachment, mentionText);
      }

      const { successCount, mainMessage } = await this.sendAnnouncementToChannels(announcementChannels, messageOptions);

      if (successCount === 0) {
        logger.error('Failed to send announcement to any channels');
        return false;
      }

      return { success: true, mainMessage, successCount };

    } catch (error) {
      logger.error('Error posting event announcement:', error);
      return false;
    }
  }

  async createMapsThread(message: Message, eventName: string, gameId: string, maps: string[], matchId?: string): Promise<ThreadChannel | null> { // NOSONAR typescript:S3776
    try {
      // Create thread - using public thread for better visibility
      const thread = await message.startThread({
        name: `${eventName} Maps`,
        autoArchiveDuration: 1440, // 24 hours (in minutes)
        reason: 'Map details for event'
      });

      // Get map notes if matchId is provided
      const mapNotes: Record<string, string> = {};
      if (matchId) {
        try {
          Object.assign(mapNotes, await getMapNotes(pgDb, matchId));
        } catch (error) {
          logger.error('Error fetching map notes for Discord:', error);
        }
      }

      // Create an embed for each map
      for (let i = 0; i < maps.length; i++) {
        const mapIdentifier = maps[i];
        const mapNumber = i + 1;
        
        // Try to find the note for this map by index to handle duplicate map names
        let mapNote = mapNotes[mapIdentifier];
        if (!mapNote) {
          // Get the clean map ID without timestamp
          const baseMapId = cleanMapId(mapIdentifier);
          
          // Find all notes that match this base map ID and get by index
          const matchingKeys = Object.keys(mapNotes).filter(key => key.startsWith(`${baseMapId}-`)).sort((a, b) => a.localeCompare(b));
          mapNote = matchingKeys[i] ? mapNotes[matchingKeys[i]] : '';
        }
        
        const mapEmbedData = await this.createMapEmbed(gameId, mapIdentifier, mapNumber, mapNote);
        if (mapEmbedData) {
          await thread.send(embedMessage(mapEmbedData.embed, { attachment: mapEmbedData.attachment }));
        }
      }

      return thread;
    } catch (error) {
      logger.error('Error creating maps thread:', error);
      return null;
    }
  }

  private async createEventEmbedWithAttachment(
    name: string,
    description: string,
    gameId: string,
    type: string,
    maps: string[],
    maxParticipants: number,
    livestreamLink?: string,
    eventImageUrl?: string,
    startDate?: string,
    _matchId?: string,
    isTournamentMatch?: boolean,
    isSeriesMatch?: boolean
  ): Promise<{ embed: EmbedBuilder; attachment?: AttachmentBuilder }> {
    const { gameName, gameColor } = await this.fetchGameDisplayData(gameId, type);

    let footerText = 'MatchExec • Sign up to participate!';
    if (isTournamentMatch) footerText = 'MatchExec • Participants assigned from tournament bracket';
    else if (isSeriesMatch) footerText = 'MatchExec • Participants assigned from series rosters';

    const embed = new EmbedBuilder()
      .setTitle(capTitle(name))
      .setDescription(description)
      .setColor(gameColor)
      .setTimestamp()
      .setFooter({ text: footerText });

    this.addBasicFields(embed, gameName, type, _matchId);
    this.addTimeFields(embed, startDate);
    await this.addMapFields(embed, maps, gameId);
    this.addLivestreamField(embed, livestreamLink);

    const attachment = await this.createEventImageAttachment(eventImageUrl, embed);

    return { embed, attachment };
  }

  private async fetchGameDisplayData(
    gameId: string,
    type: string
  ): Promise<{ gameName: string; gameColor: number }> {
    let gameName = gameId;
    let gameColor: number = type === 'competitive' ? EMBED_COLORS.competitive : EMBED_COLORS.casual;

    try {
      const gameData = await getGameDisplay(pgDb, gameId);

      if (gameData) {
        gameName = gameData.name;
        gameColor = parseHexColor(gameData.color, gameColor);
      }
    } catch (error) {
      logger.error('Error fetching game data:', error);
    }

    return { gameName, gameColor };
  }

  private addBasicFields(embed: EmbedBuilder, gameName: string, type: string, matchId?: string): void {
    embed.addFields({ name: '🎯 Game', value: gameName, inline: true });

    const isTournament = matchId?.startsWith('tournament_');
    if (!isTournament) {
      embed.addFields({
        name: '🏆 Ruleset',
        value: type === 'competitive' ? 'Competitive' : 'Casual',
        inline: true
      });
    }
  }

  private addTimeFields(embed: EmbedBuilder, startDate?: string): void {
    if (!startDate) return;

    const startTime = new Date(startDate);
    const unixTimestamp = Math.floor(startTime.getTime() / 1000);

    embed.addFields(
      { name: '🕐 Match Time', value: `<t:${unixTimestamp}:F>`, inline: true },
      { name: '⏰ Countdown', value: `<t:${unixTimestamp}:R>`, inline: true }
    );
  }

  private async addMapFields(embed: EmbedBuilder, maps: string[], gameId: string): Promise<void> {
    if (maps.length === 0) return;

    const mapDisplay = await this.buildMapDisplay(maps, gameId);

    embed.addFields({
      name: '🗺️ Maps',
      value: mapDisplay || 'Maps will be announced',
      inline: false
    });
  }

  private async buildMapDisplay(maps: string[], gameId: string): Promise<string> {

    try {
      const mapNames: string[] = [];
      for (const mapId of maps) {
        const baseMapId = cleanMapId(mapId);
        const displayName = await this.fetchMapName(gameId, baseMapId);
        mapNames.push(`**${displayName}**`);
      }

      return mapNames.join('\n');
    } catch (error) {
      logger.error('Error fetching map names for Discord:', error);
      return `${maps.length} map${maps.length > 1 ? 's' : ''} selected - See thread for details`;
    }
  }

  private async fetchMapName(gameId: string, cleanMapId: string): Promise<string> {
    try {
      const mapData = await findMapByIdOrName(pgDb, gameId, cleanMapId);

      return mapData ? mapData.name : cleanMapId;
    } catch (error) {
      logger.error(`Error fetching map name for ${cleanMapId}:`, error);
      return cleanMapId;
    }
  }

  private addLivestreamField(embed: EmbedBuilder, livestreamLink?: string): void {
    if (livestreamLink && livestreamLink.trim()) {
      embed.addFields({
        name: '📺 Livestream',
        value: `[Watch Live](${livestreamLink})`,
        inline: true
      });
    }
  }

  private async createEventImageAttachment(
    eventImageUrl: string | undefined,
    embed: EmbedBuilder
  ): Promise<AttachmentBuilder | undefined> {
    if (!eventImageUrl || !eventImageUrl.trim()) {
      return undefined;
    }

    try {
      const image = await loadImage(eventImageUrl);
      if (image) {
        const fileName = `event_image.${imageExtension(image)}`;
        const attachment = new AttachmentBuilder(image.buffer, { name: fileName });
        embed.setImage(`attachment://${fileName}`);

        logger.debug(`Created image attachment: ${fileName} (${image.buffer.length} bytes)`);
        return attachment;
      }
      logger.warning(`Event image not found: ${eventImageUrl}`);
    } catch (error) {
      logger.error(`Error handling event image ${eventImageUrl}:`, error);
    }

    return undefined;
  }

  /**
   * Fetch map data from database with fallback logic
   */
  private async fetchMapData(
    gameId: string,
    cleanMapId: string
  ): Promise<{ name: string; image_url: string | null; location: string | null; mode_id: string | null } | null> {
    // Try exact match first
    const mapData = await findMapByIdOrName(pgDb, gameId, cleanMapId);

    if (mapData) return mapData;

    // Try matching by base map name
    return this.fetchMapDataByBaseName(gameId, cleanMapId);
  }

  /**
   * Fetch map data by base name as fallback
   */
  private async fetchMapDataByBaseName(
    gameId: string,
    cleanMapId: string
  ): Promise<{ name: string; image_url: string | null; location: string | null; mode_id: string | null } | null> {
    const parts = cleanMapId.split('-');
    if (parts.length < 2) return null;

    const baseMapName = parts[0];
    const remainingParts = parts.slice(1).join('-');

    const result = await findMapByIdPattern(pgDb, gameId, `${baseMapName}%${remainingParts.split('-').pop()}`);

    return result || null;
  }

  /**
   * Create fallback embed for unknown maps
   */
  private createFallbackMapEmbed(
    mapIdentifier: string,
    mapNumber?: number
  ): { embed: EmbedBuilder; attachment?: AttachmentBuilder } {
    const title = mapNumber ? `Map ${mapNumber}: ${mapIdentifier}` : `🗺️ ${mapIdentifier}`;
    return {
      embed: new EmbedBuilder()
        .setTitle(capTitle(title))
        .setDescription('Map details not available')
        .setColor(EMBED_COLORS.muted)
    };
  }

  /**
   * Fetch mode name for a map
   */
  private async fetchModeName(modeId: string, gameId: string): Promise<string> {
    try {
      const modeData = await getMode(pgDb, gameId, modeId);
      return modeData ? modeData.name : modeId;
    } catch (error) {
      logger.error('Error fetching mode name:', error);
      return modeId;
    }
  }

  /**
   * Fetch game color for embed styling
   */
  private async fetchGameColor(gameId: string): Promise<number> {
    try {
      const gameData = await getGameDisplay(pgDb, gameId);
      return parseHexColor(gameData?.color, EMBED_COLORS.muted);
    } catch (error) {
      logger.error('Error fetching game color for map embed:', error);
    }
    return EMBED_COLORS.muted;
  }

  /**
   * Build map embed with provided data
   */
  private buildMapEmbed(
    mapData: { name: string; image_url: string | null; location: string | null; mode_id: string | null },
    modeName: string,
    gameColor: number,
    mapNumber?: number,
    mapNote?: string
  ): EmbedBuilder {
    const title = mapNumber ? `Map ${mapNumber}: ${mapData.name}` : `🗺️ ${mapData.name}`;
    const embed = new EmbedBuilder()
      .setTitle(capTitle(title))
      .setColor(gameColor)
      .addFields({ name: '🎮 Mode', value: modeName, inline: true });

    if (mapData.location) {
      embed.addFields({ name: '📍 Location', value: mapData.location, inline: true });
    }

    if (mapNote && mapNote.trim()) {
      embed.addFields({ name: '📝 Note', value: mapNote.trim(), inline: false });
    }

    return embed;
  }

  /**
   * Create map image attachment if available
   */
  private async createMapImageAttachment2(
    imageUrl: string,
    mapName: string
  ): Promise<{ attachment: AttachmentBuilder; attachmentName: string } | null> {
    try {
      const imagePath = safePublicPath(imageUrl);
      if (!imagePath) {
        logger.error(`Invalid image path rejected: ${imageUrl}`);
        return null;
      }

      if (fs.existsSync(imagePath)) {
        const attachmentName = `${mapName.replace(/[^a-zA-Z0-9]/g, '_')}.${path.extname(imagePath).slice(1)}`;
        const imageBuffer = await fs.promises.readFile(imagePath);

        if (!imageBuffer || imageBuffer.length === 0) {
          logger.error(`Map image buffer is empty for ${mapName}`);
          return null;
        }

        const attachment = new AttachmentBuilder(imageBuffer, { name: attachmentName });
        return { attachment, attachmentName };
      }
    } catch (error) {
      logger.error(`Error handling map image for ${mapName}:`, error);
    }
    return null;
  }

  private async createMapEmbed(gameId: string, mapIdentifier: string, mapNumber?: number, mapNote?: string): Promise<{ embed: EmbedBuilder; attachment?: AttachmentBuilder } | null> {

    try {
      const baseMapId = cleanMapId(mapIdentifier);
      const mapData = await this.fetchMapData(gameId, baseMapId);

      if (!mapData) {
        return this.createFallbackMapEmbed(mapIdentifier, mapNumber);
      }

      const modeName = (mapData.mode_id ? await this.fetchModeName(mapData.mode_id, gameId) : 'Unknown');
      const gameColor = await this.fetchGameColor(gameId);
      const embed = this.buildMapEmbed(mapData, modeName, gameColor, mapNumber, mapNote);

      if (mapData.image_url) {
        const imageResult = await this.createMapImageAttachment2(mapData.image_url, mapData.name);
        if (imageResult) {
          embed.setImage(`attachment://${imageResult.attachmentName}`);
          return { embed, attachment: imageResult.attachment };
        }
      }

      return { embed };

    } catch (error) {
      logger.error(`Error creating map embed for ${mapIdentifier}:`, error);
      return null;
    }
  }


  async postTimedReminder(eventData: TimedReminderData) {
    if (!this.client.isReady()) {
      logger.warning('Bot not ready');
      return false;
    }

    // Get channels configured for reminders (not announcements)
    const reminderChannels = await getChannelsForNotificationType('reminders');
    
    if (reminderChannels.length === 0) {
      logger.warning('No channels configured for reminders');
      return false;
    }

    try {
      // Create reminder embed
      const { embed, attachment } = await this.createTimedReminderEmbed(eventData);

      const { successCount, messages } = await sendToChannels(this.client, reminderChannels, embedMessage(embed, { attachment }), 'timed reminder');
      const firstMessageId = messages[0]?.id;

      if (successCount === 0) {
        logger.error('Failed to send timed reminder to any channels');
        return false;
      }

      return { success: true, successCount, messageId: firstMessageId };

    } catch (error) {
      logger.error('Error posting timed reminder:', error);
      return false;
    }
  }

  /**
   * Fetch game data for reminder embed
   */
  private async fetchReminderGameData(gameId: string, gameName?: string): Promise<{ gameName: string; gameColor: number }> {
    if (gameName) {
      return {
        gameName: gameName || gameId,
        gameColor: EMBED_COLORS.info
      };
    }

    try {
      const gameData = await getGameDisplay(pgDb, gameId);

      if (gameData) {
        return { gameName: gameData.name, gameColor: parseHexColor(gameData.color, EMBED_COLORS.info) };
      }
    } catch (error) {
      logger.error('Error fetching game data for reminder:', error);
    }

    return { gameName: gameId, gameColor: EMBED_COLORS.info };
  }

  /**
   * Format time away text for reminder
   */
  private formatTimeAwayText(timingInfo: { value: number; unit: 'minutes' | 'hours' | 'days' }): string {
    const { value, unit } = timingInfo;
    return `${value} ${unit}`;
  }

  /**
   * Add time fields to reminder embed
   */
  private addReminderTimeFields(embed: EmbedBuilder, startDate: string): void {
    const startTime = new Date(startDate);
    const unixTimestamp = Math.floor(startTime.getTime() / 1000);

    embed.addFields(
      { name: '🕐 Match Time', value: `<t:${unixTimestamp}:F>`, inline: true },
      { name: '⏰ Starts', value: `<t:${unixTimestamp}:R>`, inline: true }
    );
  }

  /**
   * Try to add original announcement link to reminder
   */
  private async addOriginalAnnouncementLink(embed: EmbedBuilder, matchId: string): Promise<void> {

    try {
      const originalMessage = await getAnnouncementMessage(pgDb, matchId);

      if (originalMessage) {
        const messageLink = `https://discord.com/channels/${this.settings?.guild_id}/${originalMessage.channel_id}/${originalMessage.message_id}`;
        embed.addFields({
          name: '📋 Match Details',
          value: `[View Original Announcement](${messageLink})`,
          inline: false
        });
      }
    } catch (error) {
      logger.error('Error finding original announcement message:', error);
    }
  }

  /**
   * Create reminder image attachment
   */
  private async createReminderImageAttachment(imageUrl: string): Promise<AttachmentBuilder | undefined> {
    if (!imageUrl || !imageUrl.trim()) return undefined;

    try {
      const image = await loadImage(imageUrl);
      if (image) {
        return new AttachmentBuilder(image.buffer, {
          name: `reminder_image.${imageExtension(image)}`
        });
      }
      logger.warning(`Reminder image not found: ${imageUrl}`);
    } catch (error) {
      logger.error(`Error handling reminder image ${imageUrl}:`, error);
    }

    return undefined;
  }

  private async createTimedReminderEmbed(eventData: TimedReminderData): Promise<{ embed: EmbedBuilder; attachment?: AttachmentBuilder }> {
    const { gameName, gameColor } = await this.fetchReminderGameData(eventData.game_id, eventData.game_name);
    const timeAwayText = this.formatTimeAwayText(eventData._timingInfo);

    const embed = new EmbedBuilder()
      .setTitle(capTitle(`🔔 ${eventData.name}`))
      .setDescription(`Match starting in **${timeAwayText}**!`)
      .setColor(gameColor)
      .setTimestamp()
      .setFooter({ text: 'MatchExec • Match Reminder' })
      .addFields({ name: '🎯 Game', value: gameName, inline: true });

    if (eventData.start_date) {
      this.addReminderTimeFields(embed, eventData.start_date);
    }

    await this.addOriginalAnnouncementLink(embed, eventData.id);

    const attachment = await this.createReminderImageAttachment(eventData.event_image_url || '');
    if (attachment && eventData.event_image_url) {
      embed.setImage(`attachment://reminder_image.${path.extname(eventData.event_image_url).slice(1)}`);
    }

    return { embed, attachment };
  }

  async postMatchStartAnnouncement(eventData: EventAnnouncementData) {
    if (!this.client.isReady()) {
      logger.warning('Bot not ready');
      return false;
    }

    // Get channels configured for match start notifications
    const matchStartChannels = await getChannelsForNotificationType('match_start');
    
    if (matchStartChannels.length === 0) {
      logger.warning('No channels configured for match start notifications');
      return false;
    }

    try {
      // Create match start embed
      const { embed, attachment } = await this.createMatchStartEmbed(eventData);

      const { successCount, messages } = await sendToChannels(this.client, matchStartChannels, embedMessage(embed, { attachment }), 'match start announcement');
      const firstMessageId = messages[0]?.id;

      if (successCount === 0) {
        logger.error('Failed to send match start announcement to any channels');
        return false;
      }

      return { success: true, successCount, messageId: firstMessageId };

    } catch (error) {
      logger.error('Error posting match start announcement:', error);
      return false;
    }
  }

  private async createMatchStartEmbed(eventData: EventAnnouncementData): Promise<{ embed: EmbedBuilder; attachment?: AttachmentBuilder }> {
    const matchData = await this.fetchMatchStartDataSafe(eventData);
    const embed = this.createBaseMatchStartEmbed(eventData, matchData);

    await this.addMapsFieldIfNeeded(embed, eventData);
    await this.addTeamFieldsIfNeeded(embed, eventData, matchData);
    await this.addMatchLinkIfNeeded(embed, eventData);
    this.addLivestreamFieldIfNeeded(embed, eventData);

    const attachment = await this.attachEventImageIfNeeded(embed, eventData);

    return { embed, attachment };
  }

  private async fetchMatchStartDataSafe(eventData: any) {

    return await fetchMatchStartData(eventData.id, eventData.game_id);
  }

  private createBaseMatchStartEmbed(eventData: any, matchData: any): EmbedBuilder {
    return new EmbedBuilder()
      .setTitle(capTitle(`🚀 ${eventData.name} - MATCH STARTING NOW!`))
      .setDescription(eventData.description || `The ${eventData.name} match is beginning!`)
      .setColor(matchData.gameColor)
      .addFields([
        { name: '🎮 Game', value: matchData.gameName, inline: true },
        { name: '🏆 Type', value: eventData.type.charAt(0).toUpperCase() + eventData.type.slice(1), inline: true },
        { name: '👥 Max Players', value: eventData.max_participants.toString(), inline: true }
      ])
      .setTimestamp()
      .setFooter({ text: 'Match Starting' });
  }

  private async addMapsFieldIfNeeded(embed: EmbedBuilder, eventData: any): Promise<void> {
    const hasMaps = eventData.maps && eventData.maps.length > 0;
    if (!hasMaps) return;

    const mapList = await buildMapListField(eventData.maps, eventData.game_id);
    embed.addFields([{ name: '🗺️ Maps', value: mapList, inline: false }]);
  }

  private async addTeamFieldsIfNeeded(embed: EmbedBuilder, eventData: any, matchData: any): Promise<void> {

    // Try new match_teams-based rendering first
    const teamRows = await fetchMatchTeamRows(eventData.id);

    if (teamRows.length > 0) {
      const active = teamRows.filter(t => !t.is_reserve);
      const reserve = teamRows.find(t => t.is_reserve);

      const isTeamMode = (matchData.scoringType ?? 'Normal') === 'Normal';
      const compact = !isTeamMode || active.length > MAX_FIELD_PER_TEAM_COUNT;

      if (compact) {
        this.addCompactParticipantFields(embed, active, isTeamMode);
      } else {
        for (const team of active) {
          if (team.participants.length === 0) continue;
          const emoji = team.team_order === 0 ? '🔵' : team.team_order === 1 ? '🔴' : '🟢';
          const header = `${emoji} ${team.team_name}`;
          const value = buildTeamFieldValue(team.participants, team.voice_channel_id || null);
          embed.addFields([{ name: header, value, inline: true }]);
        }
      }

      if (reserve && reserve.participants.length > 0) {
        const reserveList = reserve.participants
          .map(p => p.discord_user_id ? `<@${p.discord_user_id}>` : p.username)
          .join('\n');
        for (const [i, chunk] of chunkLinesForFields(reserveList.split('\n')).slice(0, 1).entries()) {
          embed.addFields([{ name: i === 0 ? '🟡 Reserves' : '🟡 Reserves (cont.)', value: chunk, inline: true }]);
        }
      }
      return;
    }

    // Legacy fallback
    const teams = await fetchTeamAssignments(eventData.id);
    this.addBlueTeamField(embed, teams.blueTeam, matchData);
    this.addRedTeamField(embed, teams.redTeam, matchData);
    this.addReservesField(embed, teams.reserves);
  }

  /**
   * Render FFA/Position matches (or matches with very many teams) as compact
   * participant lists chunked to Discord's 1024-char field limit, never
   * exceeding the 25-field embed cap (2 slots stay reserved for reserves and
   * the match link).
   */
  private addCompactParticipantFields(
    embed: EmbedBuilder,
    teams: Array<{ team_name: string; participants: Array<{ username: string; discord_user_id?: string }> }>,
    isTeamMode: boolean
  ): void {
    const lines: string[] = [];
    for (const team of teams) {
      if (team.participants.length === 0) continue;
      const names = team.participants.map(p => p.discord_user_id ? `<@${p.discord_user_id}>` : p.username);
      if (isTeamMode) {
        lines.push(`**${team.team_name}**: ${names.join(', ')}`);
      } else {
        lines.push(...names);
      }
    }
    if (lines.length === 0) return;

    const used = embed.data.fields?.length ?? 0;
    const available = Math.max(0, DISCORD_MAX_FIELDS - used - 2);
    const chunks = chunkLinesForFields(lines).slice(0, available);
    const label = isTeamMode ? 'Teams' : 'Participants';
    chunks.forEach((chunk, i) => {
      embed.addFields([{
        name: i === 0 ? `👥 ${label} (${lines.length})` : `👥 ${label} (cont.)`,
        value: chunk,
        inline: false
      }]);
    });
  }

  private addBlueTeamField(embed: EmbedBuilder, blueTeam: any[], matchData: any): void {
    if (blueTeam.length === 0) return;

    const blueFieldValue = buildTeamFieldValue(blueTeam, matchData.blueTeamVoiceChannel);
    const blueTeamHeader = matchData.team1Name ? `🔵 ${matchData.team1Name}` : '🔵 Blue Team';

    embed.addFields([{
      name: blueTeamHeader,
      value: blueFieldValue,
      inline: true
    }]);
  }

  private addRedTeamField(embed: EmbedBuilder, redTeam: any[], matchData: any): void {
    if (redTeam.length === 0) return;

    const redFieldValue = buildTeamFieldValue(redTeam, matchData.redTeamVoiceChannel);
    const redTeamHeader = matchData.team2Name ? `🔴 ${matchData.team2Name}` : '🔴 Red Team';

    embed.addFields([{
      name: redTeamHeader,
      value: redFieldValue,
      inline: true
    }]);
  }

  private addReservesField(embed: EmbedBuilder, reserves: any[]): void {
    if (reserves.length === 0) return;

    const reserveList = reserves
      .map(p => p.discord_user_id ? `<@${p.discord_user_id}>` : p.username)
      .join('\n');

    embed.addFields([{
      name: '🟡 Reserves',
      value: reserveList,
      inline: true
    }]);
  }

  private async addMatchLinkIfNeeded(embed: EmbedBuilder, eventData: any): Promise<void> {

    const matchLink = await getMatchLink(eventData.id, this.client);
    if (!matchLink) return;

    embed.addFields([{
      name: '🔗 Match Details',
      value: `[View Full Match Info](${matchLink})`,
      inline: false
    }]);
  }

  private addLivestreamFieldIfNeeded(embed: EmbedBuilder, eventData: any): void {
    if (!eventData.livestream_link) return;

    embed.addFields([{
      name: '📺 Livestream',
      value: `[Watch Live](${eventData.livestream_link})`,
      inline: false
    }]);
  }

  private async attachEventImageIfNeeded(embed: EmbedBuilder, eventData: any): Promise<AttachmentBuilder | undefined> {
    if (!eventData.event_image_url) return undefined;

    const attachment = await attachEventImage(eventData.event_image_url);
    if (!attachment) return undefined;

    const imageName = getImageAttachmentName(eventData.event_image_url);
    embed.setImage(`attachment://${imageName}`);

    return attachment;
  }

  async postMapScoreNotification(scoreData: {
    matchId: string;
    matchName: string;
    gameId: string;
    gameNumber: number;
    mapId: string;
    winner: WinnerKind;
    winningTeamName: string;
    winningPlayers: string[];
  }) {
    if (!this.client.isReady()) {
      logger.warning('Bot not ready');
      return false;
    }

    // Get channels configured for live updates (match_start)
    const liveUpdateChannels = await getChannelsForNotificationType('match_start');
    
    if (liveUpdateChannels.length === 0) {
      logger.warning('No channels configured for live updates');
      return false;
    }

    try {
      // Create score notification embed
      const { embed, attachment } = await this.createMapScoreEmbed(scoreData);

      const { successCount, messages } = await sendToChannels(this.client, liveUpdateChannels, embedMessage(embed, { attachment }), 'map score notification');
      const firstMessageId = messages[0]?.id;

      if (successCount === 0) {
        logger.error('Failed to send map score notification to any channels');
        return false;
      }

      return { success: true, successCount, messageId: firstMessageId };

    } catch (error) {
      logger.error('Error posting map score notification:', error);
      return false;
    }
  }

  /**
   * Fetch map score metadata from database
   */
  private async fetchMapScoreMetadata(
    gameId: string,
    matchId: string,
    mapId: string
  ): Promise<{
    gameName: string;
    gameColor: number;
    mapName: string;
    mapImageUrl: string | null;
    mapNote: string | null;
    totalMaps: number;
    team1Name?: string;
    team2Name?: string;
  }> {
    let gameName = gameId;
    let gameColor: number = EMBED_COLORS.result;
    let mapName = mapId;
    let mapImageUrl: string | null = null;
    let mapNote: string | null = null;
    let totalMaps = 0;
    let team1Name: string | undefined;
    let team2Name: string | undefined;

    try {
      // Get game data and team names
      const gameData = await getGameDisplay(pgDb, gameId);

      if (gameData) {
        gameName = gameData.name;
        gameColor = parseHexColor(gameData.color, gameColor);
      }

      const matchData = await getMatch(pgDb, matchId);

      if (matchData) {
        team1Name = matchData.team1_name ?? undefined;
        team2Name = matchData.team2_name ?? undefined;
      }

      // Get map data
      const baseMapId = cleanMapId(mapId);
      const mapData = await findMapByIdOrName(pgDb, gameId, baseMapId);

      if (mapData) {
        mapName = mapData.name;
        mapImageUrl = mapData.image_url;
      }

      // Get map notes
      const mapNotes = await getMapNotes(pgDb, matchId);
      if (mapNotes[mapId]) {
        mapNote = mapNotes[mapId];
      }

      // Get total maps count
      totalMaps = (await listMatchGameStatuses(pgDb, matchId)).length;
    } catch (error) {
      logger.error('Error fetching game/map data for score notification:', error);
    }

    return { gameName, gameColor, mapName, mapImageUrl, mapNote, totalMaps, team1Name, team2Name };
  }

  /**
   * Create map image attachment for embed
   */
  private async createMapImageAttachment(mapImageUrl: string, mapName: string): Promise<AttachmentBuilder | undefined> {
    try {
      const imagePath = path.join(process.cwd(), 'public', mapImageUrl.replace(/^\//, ''));

      if (fs.existsSync(imagePath)) {
        const attachmentName = `map_score_${mapName.replace(/[^a-zA-Z0-9]/g, '_')}.${path.extname(imagePath).slice(1)}`;
        const imageBuffer = await fs.promises.readFile(imagePath);

        if (!imageBuffer || imageBuffer.length === 0) {
          logger.error(`Map score image buffer is empty`);
          return undefined;
        }

        return new AttachmentBuilder(imageBuffer, { name: attachmentName });
      }
    } catch (error) {
      logger.error(`Error handling map image for score notification:`, error);
    }

    return undefined;
  }

  private async createMapScoreEmbed(scoreData: {
    matchId: string;
    matchName: string;
    gameId: string;
    gameNumber: number;
    mapId: string;
    winner: WinnerKind;
    winningTeamName: string;
    winningPlayers: string[];
  }): Promise<{ embed: EmbedBuilder; attachment?: AttachmentBuilder }> {
    // Fetch metadata
    const metadata = await this.fetchMapScoreMetadata(scoreData.gameId, scoreData.matchId, scoreData.mapId);

    // Determine winning team display name
    const winningTeamDisplay = resolveWinnerDisplayName(
      scoreData.winner,
      scoreData.winningTeamName,
      metadata.team1Name,
      metadata.team2Name
    );

    // Build embed
    const mapProgress = metadata.totalMaps > 0 ? `${scoreData.gameNumber}/${metadata.totalMaps}` : scoreData.gameNumber.toString();
    const embed = new EmbedBuilder()
      .setTitle(capTitle(`🏆 ${winningTeamDisplay} Wins Map ${scoreData.gameNumber}!`))
      .setDescription(`**${scoreData.matchName}** - ${metadata.mapName}`)
      .setColor(metadata.gameColor)
      .addFields([
        { name: '🎮 Game', value: metadata.gameName, inline: true },
        { name: '🗺️ Map', value: metadata.mapName, inline: true },
        { name: '📊 Map Progress', value: mapProgress, inline: true }
      ])
      .setTimestamp()
      .setFooter({ text: 'MatchExec • Live Score Update' });

    // Add winning team players
    if (scoreData.winningPlayers.length > 0) {
      const playersList = scoreData.winningPlayers.join('\n');
      embed.addFields([{
        name: `${winningTeamDisplay} Players`,
        value: playersList,
        inline: false
      }]);
    }

    // Add map note if available
    if (metadata.mapNote?.trim()) {
      embed.addFields([{
        name: '📝 Map Note',
        value: metadata.mapNote.trim(),
        inline: false
      }]);
    }

    // Add map image if available
    let attachment: AttachmentBuilder | undefined;
    if (metadata.mapImageUrl) {
      attachment = await this.createMapImageAttachment(metadata.mapImageUrl, metadata.mapName);
      if (attachment) {
        const attachmentName = `map_score_${metadata.mapName.replace(/[^a-zA-Z0-9]/g, '_')}.${path.extname(metadata.mapImageUrl).slice(1)}`;
        embed.setImage(`attachment://${attachmentName}`);
      }
    }

    return { embed, attachment };
  }

  async postMatchWinnerNotification(winnerData: {
    matchId: string;
    matchName: string;
    gameId: string;
    winner: WinnerKind;
    winningTeamName: string;
    winningPlayers: string[];
    team1Score: number;
    team2Score: number;
    totalMaps: number;
  }) {
    if (!this.client.isReady()) {
      logger.warning('Bot not ready');
      return false;
    }

    // Get channels configured for live updates (match_start)
    const matchEndChannels = await getChannelsForNotificationType('match_start');
    
    if (matchEndChannels.length === 0) {
      logger.warning('No channels configured for match end notifications');
      return false;
    }

    try {
      // Create match winner embed
      const { embed, attachment } = await this.createMatchWinnerEmbed(winnerData);

      const { successCount, messages } = await sendToChannels(this.client, matchEndChannels, embedMessage(embed, { attachment }), 'match winner notification');
      const firstMessageId = messages[0]?.id;

      if (successCount === 0) {
        logger.error('Failed to send match winner notification to any channels');
        return false;
      }

      return { success: true, successCount, messageId: firstMessageId };

    } catch (error) {
      logger.error('Error posting match winner notification:', error);
      return false;
    }
  }

  /**
   * Fetch game and match metadata for winner embed
   */
  private async fetchWinnerEmbedMetadata(gameId: string, matchId: string): Promise<{
    gameName: string;
    gameColor: number;
    team1Name?: string;
    team2Name?: string;
  }> {
    let gameName = gameId;
    let gameColor: number = EMBED_COLORS.result;
    let team1Name: string | undefined;
    let team2Name: string | undefined;

    try {
      const gameData = await getGameDisplay(pgDb, gameId);

      if (gameData) {
        gameName = gameData.name;
        gameColor = parseHexColor(gameData.color, gameColor);
      }

      const matchData = await getMatch(pgDb, matchId);

      if (matchData) {
        team1Name = matchData.team1_name ?? undefined;
        team2Name = matchData.team2_name ?? undefined;
      }
    } catch (error) {
      logger.error('Error fetching game data for match winner notification:', error);
    }

    return { gameName, gameColor, team1Name, team2Name };
  }

  /**
   * Generate title and description for winner embed
   */
  private generateWinnerTitleDescription(
    winnerData: {
      matchName: string;
      winner: WinnerKind;
      team1Score: number;
      team2Score: number;
    },
    winningTeamDisplay: string
  ): { title: string; description: string } {
    if (winnerData.winner === 'tie') {
      return {
        title: `🤝 ${winnerData.matchName} - Match Tied!`,
        description: `The match ended in a **${winnerData.team1Score}-${winnerData.team2Score}** tie!`
      };
    }

    // 3rd+ team / FFA / Position winners have no meaningful two-sided scoreline
    if (winnerData.winner === 'team' || winnerData.winner === 'participant') {
      return {
        title: `🏆 ${winningTeamDisplay} Wins ${winnerData.matchName}!`,
        description: `**${winnerData.matchName}** is complete! Winner: **${winningTeamDisplay}**`
      };
    }

    const losingScore = winnerData.winner === 'team1' ? winnerData.team2Score : winnerData.team1Score;
    const winningScore = winnerData.winner === 'team1' ? winnerData.team1Score : winnerData.team2Score;

    return {
      title: `🏆 ${winningTeamDisplay} Wins ${winnerData.matchName}!`,
      description: `**${winnerData.matchName}** is complete! Final score: **${winningScore}-${losingScore}**`
    };
  }

  /**
   * Get link to original match announcement
   */
  private async getOriginalMatchLink(matchId: string): Promise<string | null> {

    try {
      const originalMessage = await getAnnouncementMessage(pgDb, matchId);

      if (originalMessage && this.client.guilds.cache.first()) {
        const guildId = this.client.guilds.cache.first()?.id;
        return `https://discord.com/channels/${guildId}/${originalMessage.channel_id}/${originalMessage.message_id}`;
      }
    } catch (error) {
      logger.error('Error finding original announcement message for match winner:', error);
    }

    return null;
  }

  private async createMatchWinnerEmbed(winnerData: {
    matchId: string;
    matchName: string;
    gameId: string;
    winner: WinnerKind;
    winningTeamName: string;
    winningPlayers: string[];
    team1Score: number;
    team2Score: number;
    totalMaps: number;
  }): Promise<{ embed: EmbedBuilder; attachment?: AttachmentBuilder }> {
    // Fetch metadata
    const { gameName, gameColor, team1Name, team2Name } = await this.fetchWinnerEmbedMetadata(
      winnerData.gameId,
      winnerData.matchId
    );

    // Determine winning team display name
    const winningTeamDisplay = resolveWinnerDisplayName(
      winnerData.winner,
      winnerData.winningTeamName,
      team1Name,
      team2Name
    );

    // Generate title and description
    const { title, description } = this.generateWinnerTitleDescription(winnerData, winningTeamDisplay);

    // Adjust color for tie
    const embedColor = winnerData.winner === 'tie' ? EMBED_COLORS.tie : gameColor;

    // Build embed
    const embed = new EmbedBuilder()
      .setTitle(capTitle(title))
      .setDescription(description)
      .setColor(embedColor)
      .addFields([{ name: '🎮 Game', value: gameName, inline: true }])
      .setTimestamp()
      .setFooter({ text: 'MatchExec • Match Complete' });

    // Only 2-sided results have a meaningful "X - Y" scoreline
    if (isTwoSidedResult(winnerData.winner)) {
      embed.addFields([
        { name: '📊 Final Score', value: `${winnerData.team1Score} - ${winnerData.team2Score}`, inline: true }
      ]);
    }
    embed.addFields([{ name: '🗺️ Maps Played', value: winnerData.totalMaps.toString(), inline: true }]);

    // Add winning team players (if not a tie)
    if (winnerData.winner !== 'tie' && winnerData.winningPlayers.length > 0) {
      const playersList = winnerData.winningPlayers.join('\n');
      embed.addFields([{
        name: `${winningTeamDisplay} Players`,
        value: playersList,
        inline: false
      }]);
    }

    // Add link to original match info if available
    const matchLink = await this.getOriginalMatchLink(winnerData.matchId);
    if (matchLink) {
      embed.addFields([{
        name: '🔗 Match Details',
        value: `[View Original Match Info](${matchLink})`,
        inline: false
      }]);
    }

    return { embed };
  }

  async postTournamentWinnerNotification(tournamentData: {
    tournamentId: string;
    tournamentName: string;
    gameId: string;
    winner: string; // team ID
    winningTeamName: string;
    winningPlayers: string[];
    format: 'single-elimination' | 'double-elimination';
    totalParticipants: number;
  }) {
    if (!this.client.isReady()) {
      logger.warning('Bot not ready');
      return false;
    }

    // Get channels configured for live updates (match_start)
    const liveUpdateChannels = await getChannelsForNotificationType('match_start');

    if (liveUpdateChannels.length === 0) {
      logger.warning('No channels configured for tournament winner notifications');
      return false;
    }

    try {
      // Create tournament winner embed
      const { embed, attachment } = await this.createTournamentWinnerEmbed(tournamentData);

      const { successCount, messages } = await sendToChannels(this.client, liveUpdateChannels, embedMessage(embed, { attachment }), 'tournament winner notification');
      const firstMessageId = messages[0]?.id;

      logger.debug(`Tournament winner notification sent to ${successCount}/${liveUpdateChannels.length} channels`);
      return successCount > 0 ? { success: true, messageId: firstMessageId } : false;

    } catch (error) {
      logger.error('Error posting tournament winner notification:', error);
      return false;
    }
  }

  private async createTournamentWinnerEmbed(tournamentData: {
    tournamentId: string;
    tournamentName: string;
    gameId: string;
    winner: string;
    winningTeamName: string;
    winningPlayers: string[];
    format: 'single-elimination' | 'double-elimination';
    totalParticipants: number;
  }): Promise<{ embed: EmbedBuilder; attachment?: AttachmentBuilder }> {
    // Get game data for color and name
    let gameName = tournamentData.gameId;
    let gameColor: number = EMBED_COLORS.champion;
    let attachment: AttachmentBuilder | undefined;

    try {
      const gameData = await getGameDisplay(pgDb, tournamentData.gameId);

      if (gameData) {
        gameName = gameData.name;
        gameColor = parseHexColor(gameData.color, gameColor);
      }
    } catch (error) {
      logger.error('Error fetching game data for tournament winner:', error);
    }

    const embed = new EmbedBuilder()
      .setTitle(`🏆 Tournament Complete!`)
      .setDescription(`**${tournamentData.tournamentName}** has concluded!`)
      .setColor(gameColor)
      .setTimestamp()
      .setFooter({ text: 'MatchExec • Tournament Results' });

    // Add winner info
    embed.addFields({
      name: '👑 Champion',
      value: `**${tournamentData.winningTeamName}**`,
      inline: false
    });

    // Add winning players
    if (tournamentData.winningPlayers.length > 0) {
      const playersList = tournamentData.winningPlayers.map(player => `• ${player}`).join('\n');
      embed.addFields({
        name: '🎮 Players',
        value: playersList,
        inline: true
      });
    }

    // Add tournament details
    embed.addFields({
      name: '🎯 Game',
      value: gameName,
      inline: true
    });

    embed.addFields({
      name: '🏟️ Format',
      value: tournamentData.format === 'single-elimination' ? 'Single Elimination' : 'Double Elimination',
      inline: true
    });

    embed.addFields({
      name: '👥 Participants',
      value: `${tournamentData.totalParticipants} players`,
      inline: true
    });

    return { embed, attachment };
  }

  async postHealthAlert(alertData: {
    severity: 'critical' | 'warning';
    title: string;
    description: string;
  }): Promise<string | undefined> {
    let firstMessageId: string | undefined;
    try {
      const channels = await getChannelsForNotificationType('health_alerts');

      if (channels.length === 0) {
        logger.warning('No channels configured for health alerts');
        return undefined;
      }

      // Create embed based on severity
      const color = alertData.severity === 'critical' ? EMBED_COLORS.alertCritical : EMBED_COLORS.alertWarning;
      const icon = alertData.severity === 'critical' ? '🚨' : '⚠️';

      const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(capTitle(`${icon} ${alertData.title}`))
        .setDescription(alertData.description)
        .setTimestamp()
        .setFooter({ text: `Severity: ${alertData.severity.toUpperCase()}` });

      const { successCount, messages } = await sendToChannels(this.client, channels, embedMessage(embed), 'health alert');
      firstMessageId = messages[0]?.id;
      logger.info(`Health alert sent to ${successCount}/${channels.length} channels`);
    } catch (error) {
      logger.error('Error posting health alert:', error);
    }
    return firstMessageId;
  }

  updateSettings(settings: DiscordSettings | null) {
    this.settings = settings;
  }
}