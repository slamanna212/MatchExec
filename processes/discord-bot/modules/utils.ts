import type { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, Client, EmbedBuilder, Message } from 'discord.js';
import type { DiscordChannel } from '../../../shared/types';
import { logger } from '../../../src/lib/logger/server';
import { db as pgDb } from '../../../lib/db';
import { listChannelsForNotification, type NotificationType } from '../../../src/lib/discord-channels';
import { EMBED_COLORS, parseHexColor } from './embed-colors';

/** Truncate a string to fit Discord's title limit (embed: 256, modal: 45). */
export function capTitle(s: string, max = 256): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)  }…`;
}

export { safePublicPath } from '../utils/image-source';

/**
 * Text channels with the given notification flag (`send_<type>`), in the shape the handlers use. Logs and returns []
 * when the lookup fails so one broken query never stops a post to the other channel types.
 */
export async function getChannelsForNotificationType(notificationType: NotificationType): Promise<DiscordChannel[]> {
  try {
    const channels = await listChannelsForNotification(pgDb, notificationType);
    return channels.map(channel => ({
      id: channel.id,
      discord_channel_id: channel.discord_channel_id,
      channel_name: channel.channel_name ?? undefined,
      channel_type: channel.channel_type as 'text' | 'voice',
      send_announcements: channel.send_announcements,
      send_reminders: channel.send_reminders,
      send_match_start: channel.send_match_start,
      send_signup_updates: channel.send_signup_updates,
      send_health_alerts: channel.send_health_alerts,
      send_series_updates: channel.send_series_updates,
      last_name_refresh: channel.last_name_refresh?.toISOString(),
      created_at: channel.created_at.toISOString(),
      updated_at: channel.updated_at.toISOString()
    }));
  } catch (error) {
    logger.error(`Error fetching channels for ${notificationType}:`, error);
    return [];
  }
}

/** What the handlers pass to `channel.send()` for an embed post. */
export interface EmbedMessage {
  content?: string;
  embeds: EmbedBuilder[];
  components?: ActionRowBuilder<ButtonBuilder>[];
  files?: AttachmentBuilder[];
}

/** One embed plus the optional mention text, buttons and image attachment. */
export function embedMessage(
  embed: EmbedBuilder,
  opts: { content?: string; components?: ActionRowBuilder<ButtonBuilder>[]; attachment?: AttachmentBuilder } = {}
): EmbedMessage {
  return {
    ...(opts.content !== undefined ? { content: opts.content } : {}),
    embeds: [embed],
    ...(opts.components ? { components: opts.components } : {}),
    ...(opts.attachment ? { files: [opts.attachment] } : {}),
  };
}

/**
 * Sends the same message to every channel. A channel that fails (deleted, no permission) is logged and skipped so the
 * others still get the post. Returns the sent messages in channel order.
 */
export async function sendToChannels(
  client: Client,
  channels: DiscordChannel[],
  message: EmbedMessage,
  label: string
): Promise<{ successCount: number; messages: Message[] }> {
  const messages: Message[] = [];
  for (const channelConfig of channels) {
    try {
      const channel = await client.channels.fetch(channelConfig.discord_channel_id);
      if (channel?.isTextBased() && 'send' in channel) messages.push(await channel.send(message));
    } catch (error) {
      logger.error(`Failed to send ${label} to channel ${channelConfig.discord_channel_id}:`, error);
    }
  }
  return { successCount: messages.length, messages };
}

export class Utils {
  getChannelsForNotificationType(notificationType: NotificationType): Promise<DiscordChannel[]> {
    return getChannelsForNotificationType(notificationType);
  }

  parseGameColor(colorString?: string): number {
    return parseHexColor(colorString, EMBED_COLORS.casual);
  }

  generateId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`; // NOSONAR: non-security internal ID generation
  }

  formatUptime(uptimeSeconds: number): string {
    const hours = Math.floor(uptimeSeconds / 3600);
    const minutes = Math.floor((uptimeSeconds % 3600) / 60);
    const seconds = Math.floor(uptimeSeconds % 60);
    return `${hours}h ${minutes}m ${seconds}s`;
  }
}