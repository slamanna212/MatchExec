/** `/api/channels/**`: Discord notification channels (settings page + welcome flow). Thin handlers over `src/lib/discord-channels.ts`. */
import { Hono, type Context } from 'hono';
import { db } from '../../../lib/db';
import { logger } from '@/lib/logger';
import {
  channelExistsByDiscordId, createChannel, deleteChannel, getChannel, listChannels, setChannelName, toChannelDto,
  updateChannelFlags,
} from '@/lib/discord-channels';
import { getAnyDiscordSettings, getDiscordSettings } from '@/lib/settings';
import { discordIdError } from '@/shared/discord-ids';
import { HttpError, idParam, readJsonObject } from '../http';

const NOTIFICATION_FLAGS = ['send_announcements', 'send_reminders', 'send_match_start', 'send_signup_updates', 'send_health_alerts', 'send_series_updates'] as const;

/** A channel that receives nothing is dead weight (and what the "add" form produced when no box was ticked). */
function noNotificationTypes(body: Record<string, unknown>): string | null {
  return NOTIFICATION_FLAGS.some((flag) => Boolean(body[flag])) ? null : 'Pick at least one notification type for this channel';
}

const readBody = (c: Context) => readJsonObject<Record<string, any>>(c);

type RefreshResult = { updated: number; removed: number; error?: string };

async function refreshChannel(channel: { id: string; discord_channel_id: string }, botToken: string): Promise<RefreshResult> {
  const response = await fetch(`https://discord.com/api/v10/channels/${channel.discord_channel_id}`, {
    method: 'GET',
    headers: { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' },
  });

  if (response.ok) {
    const discordChannel = (await response.json()) as { name?: string };
    if (discordChannel?.name) {
      await setChannelName(db, channel.id, discordChannel.name);
      return { updated: 1, removed: 0 };
    }
    return { updated: 0, removed: 0 };
  }

  if (response.status === 404) {
    await deleteChannel(db, channel.id);
    logger.info(`Removed deleted Discord channel ${channel.discord_channel_id} from database`);
    return { updated: 0, removed: 1 };
  }

  return { updated: 0, removed: 0, error: `Failed to refresh channel ${channel.discord_channel_id}: HTTP ${response.status}` };
}

export const channels = new Hono()
  .get('/', async (c) => {
    return c.json((await listChannels(db)).map(toChannelDto));
  })
  .post('/', async (c) => {
    const body = await readBody(c);
    const discordChannelId = body.discord_channel_id as string;
    const channelType = body.channel_type as string;

    if (!discordChannelId || !channelType) throw HttpError.badRequest('Channel ID and type are required');
    if (!['text', 'voice'].includes(channelType)) throw HttpError.badRequest('Channel type must be text or voice');
    if (channelType === 'voice') {
      throw HttpError.badRequest('Voice channels are automatically created and cannot be manually added');
    }
    const idError = discordIdError(discordChannelId, 'Channel ID', true);
    if (idError) throw HttpError.badRequest(idError);
    const noFlags = noNotificationTypes(body);
    if (noFlags) throw HttpError.badRequest(noFlags);
    if (await channelExistsByDiscordId(db, discordChannelId.trim())) throw HttpError.conflict('Channel already exists');

    const guildId = (await getAnyDiscordSettings(db))?.guild_id;
    if (!guildId) throw HttpError.badRequest('Discord guild not configured');

    const id = await createChannel(db, {
      guild_id: guildId,
      discord_channel_id: discordChannelId.trim(),
      channel_type: 'text',
      send_announcements: Boolean(body.send_announcements ?? false),
      send_reminders: Boolean(body.send_reminders ?? false),
      send_match_start: Boolean(body.send_match_start ?? false),
      send_signup_updates: Boolean(body.send_signup_updates ?? false),
      send_health_alerts: Boolean(body.send_health_alerts ?? false),
      send_series_updates: Boolean(body.send_series_updates ?? false),
    });
    return c.json({ success: true, id, message: 'Channel created successfully' });
  })
  .post('/refresh-names', async (c) => {
    const settings = await getDiscordSettings(db);
    if (!settings?.bot_token || !settings?.guild_id) throw HttpError.badRequest('Discord bot not configured');

    const rows = await listChannels(db);
    let updatedCount = 0;
    let removedCount = 0;
    const errors: string[] = [];

    for (const channel of rows) {
      try {
        const result = await refreshChannel(channel, settings.bot_token);
        updatedCount += result.updated;
        removedCount += result.removed;
        if (result.error) { errors.push(result.error); logger.error(result.error); }
      } catch (error) {
        const message = `Failed to refresh channel ${channel.discord_channel_id}: ${error instanceof Error ? error.message : 'Unknown error'}`;
        errors.push(message);
        logger.error(message);
      }
    }

    return c.json({
      success: true,
      updated_count: updatedCount,
      removed_count: removedCount,
      total_channels: rows.length,
      errors: errors.length > 0 ? errors : undefined,
    });
  })
  .put('/:channelId', async (c) => {
    const channelId = idParam(c, 'channelId');
    const body = await readBody(c);

    const channel = await getChannel(db, channelId);
    if (!channel) throw HttpError.notFound('Channel not found');
    if (channel.channel_type !== 'text') throw HttpError.badRequest('Notification settings only apply to text channels');
    const noFlags = noNotificationTypes(body);
    if (noFlags) throw HttpError.badRequest(noFlags);

    await updateChannelFlags(db, channelId, {
      send_announcements: Boolean(body.send_announcements ?? false),
      send_reminders: Boolean(body.send_reminders ?? false),
      send_match_start: Boolean(body.send_match_start ?? false),
      send_signup_updates: Boolean(body.send_signup_updates ?? false),
      send_health_alerts: Boolean(body.send_health_alerts ?? false),
      send_series_updates: Boolean(body.send_series_updates ?? false),
    });
    return c.json({ success: true, message: 'Channel notification settings updated successfully' });
  })
  .delete('/:channelId', async (c) => {
    const channelId = idParam(c, 'channelId');

    if (!(await getChannel(db, channelId))) throw HttpError.notFound('Channel not found');
    await deleteChannel(db, channelId);
    return c.json({ success: true, message: 'Channel deleted successfully' });
  });
