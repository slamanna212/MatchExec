import type {
  Client,
  ChatInputCommandInteraction,
  ButtonInteraction,
  ModalSubmitInteraction,
  StringSelectMenuInteraction
} from 'discord.js';
import {
  SlashCommandBuilder,
  REST,
  Routes,
  MessageFlags,
  ModalBuilder,
  ActionRowBuilder,
  TextInputBuilder,
  TextInputStyle,
  StringSelectMenuBuilder,
  EmbedBuilder,
  ButtonBuilder,
  ButtonStyle
} from 'discord.js';
import type { DiscordSettings } from '../../../shared/types';
import { logger } from '../../../src/lib/logger/server';
import { db as pgDb } from '../../../lib/db';
import { countFailed } from '../../../src/lib/discord-queues';
import { getAnnouncementMessage } from '../../../src/lib/discord-messages';
import { countParticipants, getMatch, getMatchWithGame, getMatchSignupLimit, isSignedUp, listActiveMatchSignups, listActiveMatchSummaries } from '../../../src/lib/matches';
import {
  getTeamName, getTournamentSignupLimit, getTournamentWithGameDisplay, isSignedUp as isTournamentSignedUp, listActiveTournamentSignups,
  listActiveTournamentSummaries, listTeamsByName, countParticipants as countTournamentParticipants, MAX_TOURNAMENT_TEAM_NAME_LENGTH,
} from '../../../src/lib/tournaments';
import { capTitle } from './utils';

// Import SignupFormLoader
import { SignupFormLoader } from '../../../lib/signup-forms';
import { version } from '../../../package.json';

// Import helper functions
import { NEW_TEAM_MODAL_PREFIX, parseModalCustomId } from '../utils/id-parsers';
import {
  collectFormData,
  DuplicateSignupError,
  insertParticipant,
  getParticipantCount,
  buildConfirmationMessage
} from './interaction-helpers';
import { sendDM, buildSignupWelcomeEmbed } from './dm-builder';
import { SeriesRegistrationHandler } from './series-registration-handler';
import { isUnscheduled } from '../../../shared/schedule';
import { EMBED_COLORS } from './embed-colors';

interface EventData {
  max_signups: number;
  game_id: string;
  allow_player_team_selection?: boolean;
  allow_discord_team_creation?: boolean;
}

/** Button of the tournament team picker that opens the "Create a team" modal. */
const NEW_TEAM_BUTTON_PREFIX = 'tournament_newteam:';
/** Modal field holding the new team's name (prefixed so it never clashes with a game's signup field id). */
const NEW_TEAM_NAME_FIELD = 'mx_new_team_name';
const SELECT_MAX_OPTIONS = 25;
const MODAL_MAX_ROWS = 5;

type SignupFormDef = NonNullable<Awaited<ReturnType<typeof SignupFormLoader.loadSignupForm>>>;

/** Text input rows for a game's signup fields (at most `max`; a modal holds five rows). */
function signupFieldRows(signupForm: SignupFormDef, max = MODAL_MAX_ROWS): ActionRowBuilder<TextInputBuilder>[] {
  return signupForm.fields.slice(0, max).map((field) => {
    const textInput = new TextInputBuilder()
      .setCustomId(field.id)
      .setLabel(field.label)
      .setStyle(field.type === 'largetext' ? TextInputStyle.Paragraph : TextInputStyle.Short)
      .setRequired(field.required)
      .setMaxLength(field.type === 'largetext' ? 1000 : 100);
    if (field.placeholder) textInput.setPlaceholder(field.placeholder);
    return new ActionRowBuilder<TextInputBuilder>().addComponents(textInput);
  });
}

/**
 * Checks if a user is already signed up for an event
 */
async function checkExistingParticipant(
  eventId: string,
  userId: string,
  isTournament: boolean
): Promise<boolean> {
  return isTournament ? isTournamentSignedUp(pgDb, eventId, userId) : isSignedUp(pgDb, eventId, userId);
}

/**
 * Checks if an event is at capacity
 */
async function checkEventCapacity(
  eventId: string,
  isTournament: boolean
): Promise<{ isFull: boolean; eventData: EventData | null }> {
  if (!isTournament) {
    const limit = await getMatchSignupLimit(pgDb, eventId);
    const count = await countParticipants(pgDb, eventId);
    const eventData = limit ? { game_id: limit.game_id, max_signups: limit.max_signups ?? 0 } : null;
    return { isFull: count >= (eventData?.max_signups || 16), eventData };
  }

  const participantCount = await countTournamentParticipants(pgDb, eventId);
  const limit = await getTournamentSignupLimit(pgDb, eventId);
  const eventData: EventData | null = limit
    ? {
        game_id: limit.game_id, max_signups: limit.max_participants ?? 999999, allow_player_team_selection: limit.allow_player_team_selection,
        allow_discord_team_creation: limit.allow_player_team_selection && limit.allow_discord_team_creation,
      }
    : null;

  return { isFull: participantCount >= (eventData?.max_signups || 16), eventData };
}

/**
 * Shows the tournament team picker: a select menu of the existing teams and, when the tournament allows it, a
 * "Create a team" button. Returns false when there is nothing to pick (no teams and no team creation).
 */
async function showTeamSelectionMenu(
  interaction: ButtonInteraction,
  eventId: string,
  allowCreate: boolean
): Promise<boolean> {
  const teams = await listTeamsByName(pgDb, eventId);

  if (teams.length === 0 && !allowCreate) {
    return false;
  }

  const components: Array<ActionRowBuilder<StringSelectMenuBuilder> | ActionRowBuilder<ButtonBuilder>> = [];
  if (teams.length > 0) {
    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`team_select_${eventId}`)
      .setPlaceholder('Select a team')
      .addOptions(teams.slice(0, SELECT_MAX_OPTIONS).map(team => ({
        label: capTitle(team.team_name, 100),
        value: team.id,
        description: capTitle(`Join ${team.team_name}`, 100)
      })));
    components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu));
  }
  if (allowCreate) {
    components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`${NEW_TEAM_BUTTON_PREFIX}${eventId}`).setLabel('➕ Create a team').setStyle(ButtonStyle.Primary),
    ));
  }

  let content = '👥 Please select a team to join:';
  if (allowCreate) content = teams.length > 0 ? '👥 Select a team to join, or create your own:' : '👥 No teams yet. Create one to sign up:';

  await interaction.reply({ content, components, flags: MessageFlags.Ephemeral });

  return true;
}

/**
 * Shows signup modal with game-specific form
 */
async function showSignupModal(
  interaction: ButtonInteraction,
  eventId: string,
  gameId: string
): Promise<boolean> {
  const signupForm = await SignupFormLoader.loadSignupForm(gameId);

  if (!signupForm) {
    await interaction.reply({
      content: '❌ Could not load signup form. Please try again.',
      flags: MessageFlags.Ephemeral
    });
    return false;
  }

  const modal = new ModalBuilder()
    .setCustomId(`signup_form_${eventId}`)
    .setTitle('Event Sign Up');

  modal.addComponents(...signupFieldRows(signupForm));
  await interaction.showModal(modal);

  return true;
}

export class InteractionHandler {
  private pendingTeamSelections = new Map<string, { eventId: string; teamId: string }>();
  private seriesRegistration = new SeriesRegistrationHandler();

  constructor(
    private client: Client,
    private settings: DiscordSettings | null,
    private sendSignupNotification: (eventId: string, signupInfo: {
      username: string;
      discordUserId: string;
      signupData: {[key: string]: string};
      participantCount: number;
    }) => Promise<void>
  ) {}

  async registerSlashCommands() {
    if (!this.settings?.bot_token || !this.settings?.guild_id) {
      logger.warning('Missing bot token or guild ID, skipping command registration');
      return;
    }

    const commands = [
      new SlashCommandBuilder()
        .setName('status')
        .setDescription('Check bot status and configuration'),
      new SlashCommandBuilder()
        .setName('matches')
        .setDescription('List upcoming and active matches (up to 5)'),
      new SlashCommandBuilder()
        .setName('tournaments')
        .setDescription('List upcoming and active tournaments (up to 5)'),
      new SlashCommandBuilder()
        .setName('help')
        .setDescription('Get links to MatchExec documentation'),
      new SlashCommandBuilder()
        .setName('mine')
        .setDescription('View your active match and tournament signups')
    ];

    try {
      const rest = new REST().setToken(this.settings.bot_token);
      

      await rest.put(
        Routes.applicationGuildCommands(this.client.user!.id, this.settings.guild_id),
        { body: commands }
      );

    } catch (error) {
      logger.error('Error registering slash commands:', error);
    }
  }

  async handleSlashCommand(interaction: ChatInputCommandInteraction) {
    const { commandName } = interaction;

    try {
      switch (commandName) {
        case 'status':
          await this.handleStatusCommand(interaction);
          break;
        case 'matches':
          await this.handleMatchesCommand(interaction);
          break;
        case 'tournaments':
          await this.handleTournamentsCommand(interaction);
          break;
        case 'help':
          await this.handleHelpCommand(interaction);
          break;
        case 'mine':
          await this.handleMineCommand(interaction);
          break;
        default:
          await interaction.reply({
            content: '❌ Unknown command.',
            flags: MessageFlags.Ephemeral
          });
      }
    } catch (error) {
      logger.error('Error handling slash command:', error);
      
      const errorMessage = '❌ An error occurred while processing your command.';
      
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content: errorMessage, flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ content: errorMessage, flags: MessageFlags.Ephemeral });
      }
    }
  }

  private async handleStatusCommand(interaction: ChatInputCommandInteraction) {
    const uptime = process.uptime();
    const uptimeString = `${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m ${Math.floor(uptime % 60)}s`;

    const queueDepth = await countFailed(pgDb, ['announcement', 'reminder', 'matchStart', 'playerReminder']);

    const status = [
      `🤖 **MatchExec Bot Status**`,
      `✅ Bot Online`,
      `🔖 Version: v${version}`,
      `⏱️ Uptime: ${uptimeString}`,
      `📡 Ping: ${this.client.ws.ping}ms`,
      `🗄️ Database: ✅ Connected`,
      `📬 Queue: ${queueDepth === 0 ? '✅ No failures' : `⚠️ ${queueDepth} failed`}`
    ].join('\n');

    await interaction.reply({
      content: status,
      flags: MessageFlags.Ephemeral
    });
  }

  private getStatusEmoji(status: string): string {
    switch (status) {
      case 'created': return '🟡';
      case 'gather':  return '🟢';
      case 'assign':  return '🔵';
      case 'battle':  return '⚔️';
      default:        return '⚪';
    }
  }

  private buildEventField(
    item: { id: string; name: string; status: string; start_date: string | null; game_name: string },
    msg: { message_id: string; channel_id: string } | undefined,
    guildId: string | undefined
  ) {
    const parts: string[] = [`🎮 ${item.game_name}`];
    if (item.start_date && !isUnscheduled(item.start_date)) {
      const ts = Math.floor(new Date(item.start_date).getTime() / 1000);
      if (!isNaN(ts)) parts.push(`🕐 <t:${ts}:R>`);
    }
    if (msg && guildId) {
      parts.push(`[View Announcement](https://discord.com/channels/${guildId}/${msg.channel_id}/${msg.message_id})`);
    }
    return { name: `${this.getStatusEmoji(item.status)} ${item.name}`, value: parts.join(' · '), inline: false as const };
  }

  private async handleMatchesCommand(interaction: ChatInputCommandInteraction) {
    const matches = (await listActiveMatchSummaries(pgDb, 5)).map(m => ({ ...m, start_date: m.start_date.toISOString() as string | null }));

    if (!matches.length) {
      await interaction.reply({ content: 'No active matches found.', flags: MessageFlags.Ephemeral });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('📋 Upcoming Matches')
      .setColor(EMBED_COLORS.brand)
      .setDescription('🟢 Signups Open · 🔵 Teams Assigned · ⚔️ In Progress')
      .setFooter({ text: 'Showing up to 5 active matches' });

    for (const match of matches) {
      const msg = await getAnnouncementMessage(pgDb, match.id);
      embed.addFields(this.buildEventField(match, msg, this.settings?.guild_id));
    }

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }

  private async handleHelpCommand(interaction: ChatInputCommandInteraction) {
    const embed = new EmbedBuilder()
      .setTitle('📚 MatchExec Documentation')
      .setColor(EMBED_COLORS.brand)
      .setURL('https://docs.matchexec.com')
      .setDescription('Find guides and references for MatchExec at [docs.matchexec.com](https://docs.matchexec.com).')
      .addFields(
        { name: '📋 Matches', value: '[Match Lifecycle](https://docs.matchexec.com/docs/matches/match-lifecycle/)', inline: false },
        { name: '🏆 Tournaments', value: '[Tournament Lifecycle](https://docs.matchexec.com/docs/tournaments/tournament-lifecycle/)', inline: false },
        { name: '🤖 Slash Commands', value: '[Discord Slash Commands](https://docs.matchexec.com/docs/discord/slash-commands/)', inline: false }
      );

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }

  private async handleTournamentsCommand(interaction: ChatInputCommandInteraction) {
    const tournaments = (await listActiveTournamentSummaries(pgDb, 5)).map(t => ({ ...t, start_date: t.start_date?.toISOString() ?? null }));

    if (!tournaments.length) {
      await interaction.reply({ content: 'No active tournaments found.', flags: MessageFlags.Ephemeral });
      return;
    }

    const embed = new EmbedBuilder()
      .setTitle('🏆 Upcoming Tournaments')
      .setColor(EMBED_COLORS.brand)
      .setDescription('🟢 Signups Open · 🔵 Teams Assigned · ⚔️ In Progress')
      .setFooter({ text: 'Showing up to 5 active tournaments' });

    for (const tournament of tournaments) {
      const msg = await getAnnouncementMessage(pgDb, tournament.id);
      const field = this.buildEventField(tournament, msg, this.settings?.guild_id);
      const formatLabel = tournament.format === 'double-elimination' ? 'DE' : 'SE';
      // Insert format badge after game name
      const extraParts = field.value.split(' · ').slice(1);
      field.value = [`🎮 ${tournament.game_name}`, `🏟️ ${formatLabel}`, ...extraParts].join(' · ');
      embed.addFields(field);
    }

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }

  private async handleMineCommand(interaction: ChatInputCommandInteraction) {
    const discordUserId = interaction.user.id;

    const matches = (await listActiveMatchSignups(pgDb, discordUserId)).map(m => ({ ...m, start_date: m.start_date.toISOString() as string | null }));

    const tournaments = (await listActiveTournamentSignups(pgDb, discordUserId)).map(t => ({ ...t, start_date: t.start_date?.toISOString() ?? null }));

    if (!matches.length && !tournaments.length) {
      await interaction.reply({ content: 'You have no active match or tournament signups.', flags: MessageFlags.Ephemeral });
      return;
    }

    const showLabels = matches.length > 0 && tournaments.length > 0;

    const embed = new EmbedBuilder()
      .setTitle('📋 Your Signups')
      .setColor(EMBED_COLORS.brand);

    if (matches.length) {
      if (showLabels) embed.addFields({ name: 'Matches', value: '​', inline: false });
      for (const match of matches) {
        const msg = await getAnnouncementMessage(pgDb, match.id);
        embed.addFields(this.buildEventField(match, msg, this.settings?.guild_id));
      }
    }

    if (tournaments.length) {
      if (showLabels) embed.addFields({ name: 'Tournaments', value: '​', inline: false });
      for (const tournament of tournaments) {
        const msg = await getAnnouncementMessage(pgDb, tournament.id);
        embed.addFields(this.buildEventField(tournament, msg, this.settings?.guild_id));
      }
    }

    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
  }

  private async getPreSignupDenial(eventId: string, userId: string, isTournament: boolean): Promise<string | null> {
    if (!isTournament) {
      const matchData = await getMatch(pgDb, eventId);
      if (matchData?.tournament_id) return '❌ This is a tournament match - participants are assigned from the tournament bracket. You cannot sign up directly.';
    }
    if (await checkExistingParticipant(eventId, userId, isTournament)) return '✅ You are already signed up for this event!';
    return null;
  }

  async handleButtonInteraction(interaction: ButtonInteraction) {
    if (await this.seriesRegistration.handleButton(interaction)) return;
    if (interaction.customId.startsWith(NEW_TEAM_BUTTON_PREFIX)) {
      await this.handleCreateTeamButton(interaction, interaction.customId.slice(NEW_TEAM_BUTTON_PREFIX.length));
      return;
    }
    if (!interaction.customId.startsWith('signup_')) return;

    const eventId = interaction.customId.replace('signup_', '');
    const isTournament = eventId.startsWith('tournament_');

    try {
      const denial = await this.getPreSignupDenial(eventId, interaction.user.id, isTournament);
      if (denial) { await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral }); return; }

      // NOTE: We cannot defer this interaction because it may show a modal, and showModal() must
      // be the immediate response. We rely on signup form pre-loading at bot startup so
      // loadSignupForm() is instant (cache hit), keeping total time under Discord's 3-second limit.

      const { isFull, eventData } = await checkEventCapacity(eventId, isTournament);
      if (isFull) { await interaction.reply({ content: '❌ This event is full!', flags: MessageFlags.Ephemeral }); return; }
      if (!eventData) { await interaction.reply({ content: '❌ Event not found!', flags: MessageFlags.Ephemeral }); return; }

      if (isTournament && eventData.allow_player_team_selection === true) {
        const teamSelectionShown = await showTeamSelectionMenu(interaction, eventId, eventData.allow_discord_team_creation === true);
        if (teamSelectionShown) return;
      }

      await showSignupModal(interaction, eventId, eventData.game_id);

    } catch (error) {
      logger.error('Error handling signup button:', error);
      await interaction.reply({ content: '❌ An error occurred. Please try again.', flags: MessageFlags.Ephemeral });
    }
  }

  /** "Create a team" from the tournament team picker: a modal with the team name and the game's signup fields. */
  private async handleCreateTeamButton(interaction: ButtonInteraction, eventId: string) {
    try {
      const denial = await this.getPreSignupDenial(eventId, interaction.user.id, true);
      if (denial) { await interaction.reply({ content: denial, flags: MessageFlags.Ephemeral }); return; }

      const { isFull, eventData } = await checkEventCapacity(eventId, true);
      if (!eventData) { await interaction.reply({ content: '❌ Event not found!', flags: MessageFlags.Ephemeral }); return; }
      if (isFull) { await interaction.reply({ content: '❌ This event is full!', flags: MessageFlags.Ephemeral }); return; }
      if (!eventData.allow_discord_team_creation) {
        await interaction.reply({ content: '❌ Teams can not be created from Discord for this tournament.', flags: MessageFlags.Ephemeral });
        return;
      }

      const signupForm = await SignupFormLoader.loadSignupForm(eventData.game_id);
      if (!signupForm) {
        await interaction.reply({ content: '❌ Could not load signup form. Please try again.', flags: MessageFlags.Ephemeral });
        return;
      }

      const modal = new ModalBuilder()
        .setCustomId(`${NEW_TEAM_MODAL_PREFIX}${eventId}`)
        .setTitle('Create a Team & Sign Up');
      modal.addComponents(
        new ActionRowBuilder<TextInputBuilder>().addComponents(
          new TextInputBuilder().setCustomId(NEW_TEAM_NAME_FIELD).setLabel('Team name').setStyle(TextInputStyle.Short)
            .setRequired(true).setMaxLength(MAX_TOURNAMENT_TEAM_NAME_LENGTH),
        ),
        ...signupFieldRows(signupForm, MODAL_MAX_ROWS - 1),
      );
      await interaction.showModal(modal);
    } catch (error) {
      logger.error('Error handling create team button:', error);
      await interaction.reply({ content: '❌ An error occurred. Please try again.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
    }
  }

  async handleModalSubmit(interaction: ModalSubmitInteraction) {
    if (await this.seriesRegistration.handleModalSubmit(interaction)) return;
    if (!interaction.customId.startsWith('signup_form_')) return;

    logger.debug('Processing signup modal:', interaction.customId);

    // Parse modal custom ID
    const parsedId = parseModalCustomId(interaction.customId);
    if (!parsedId) {
      logger.error('Failed to parse modal custom ID:', interaction.customId);
      return;
    }

    // Retrieve and consume pending team selection (stored when user chose a team from the dropdown)
    const pending = this.pendingTeamSelections.get(interaction.user.id);
    this.pendingTeamSelections.delete(interaction.user.id);
    if (pending && pending.eventId === parsedId.eventId && !parsedId.selectedTeamId && !parsedId.newTeam) {
      parsedId.selectedTeamId = pending.teamId;
    }
    if (parsedId.newTeam) {
      parsedId.newTeamName = interaction.fields.getTextInputValue(NEW_TEAM_NAME_FIELD).trim();
    }

    logger.debug('Parsed signup modal ID:', { eventId: parsedId.eventId, isTournament: parsedId.isTournament, teamId: parsedId.selectedTeamId });

    try {
      // Get game ID to load the signup form structure
      logger.debug(`Querying ${parsedId.isTournament ? 'tournaments' : 'matches'} for event ID:`, parsedId.eventId);

      const eventData = parsedId.isTournament
        ? await getTournamentSignupLimit(pgDb, parsedId.eventId)
        : await getMatch(pgDb, parsedId.eventId);

      if (!eventData) {
        throw new Error('Event not found');
      }

      // Load signup form to get field structure
      const signupForm = await SignupFormLoader.loadSignupForm(eventData.game_id);
      if (!signupForm) {
        throw new Error('Could not load signup form');
      }

      // Collect form data
      const { signupData, displayUsername } = collectFormData(interaction, signupForm);

      // Insert participant into database
      await insertParticipant(parsedId, interaction, displayUsername, signupData, this.client);

      // Get participant count
      const participantCount = await getParticipantCount(parsedId.eventId, parsedId.isTournament);

      // Build confirmation message
      const confirmationMessage = await buildConfirmationMessage(
        parsedId,
        signupForm,
        signupData,
        participantCount
      );

      await interaction.reply({
        content: confirmationMessage,
        flags: MessageFlags.Ephemeral
      });

      // Send signup notification to configured channels
      await this.sendSignupNotification(parsedId.eventId, {
        username: displayUsername,
        discordUserId: interaction.user.id,
        signupData: signupData,
        participantCount: participantCount
      });

      // Send welcome DM to the player if enabled
      if (this.settings?.signup_dm_enabled) {
        const eventRow = parsedId.isTournament
          ? await getTournamentWithGameDisplay(pgDb, parsedId.eventId).then(t => t
              ? { name: t.name, game_name: t.game_name ?? '', game_color: t.game_color ?? undefined, start_date: t.start_date?.toISOString() }
              : undefined)
          : await getMatchWithGame(pgDb, parsedId.eventId).then(m => m
              ? { name: m.name, game_name: m.game_name ?? '', game_color: m.game_color ?? undefined, start_date: m.start_date.toISOString() }
              : undefined);
        if (eventRow) {
          let announcementUrl: string | null = null;
          if (interaction.guildId) {
            const msgRow = await getAnnouncementMessage(pgDb, parsedId.eventId);
            if (msgRow) {
              announcementUrl = `https://discord.com/channels/${interaction.guildId}/${msgRow.channel_id}/${msgRow.message_id}`;
            }
          }
          const embed = buildSignupWelcomeEmbed(
            eventRow.name,
            eventRow.game_name,
            eventRow.game_color,
            eventRow.start_date,
            parsedId.isTournament,
            this.settings.player_reminder_minutes,
            announcementUrl
          );
          await sendDM(this.client, interaction.user.id, embed);
        }
      }

    } catch (error) {
      logger.error('Error processing signup:', error);

      if (error instanceof DuplicateSignupError || (error instanceof Error && error.message?.includes('UNIQUE constraint failed'))) {
        await interaction.reply({
          content: '❌ You are already signed up for this event!',
          flags: MessageFlags.Ephemeral
        });
      } else {
        await interaction.reply({
          content: `❌ Failed to sign up: ${error instanceof Error ? error.message : 'Unknown error'}. Please try again.`,
          flags: MessageFlags.Ephemeral
        });
      }
    }
  }

  async handleStringSelectMenu(interaction: StringSelectMenuInteraction) {
    if (await this.seriesRegistration.handleStringSelectMenu(interaction)) return;
    if (!interaction.customId.startsWith('team_select_')) return;

    const eventId = interaction.customId.replace('team_select_', '');
    const selectedTeamId = interaction.values[0];

    try {
      {
        // Check if user is already signed up
        if (await isTournamentSignedUp(pgDb, eventId, interaction.user.id)) {
          await interaction.reply({
            content: '✅ You are already signed up for this tournament!',
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        // Get tournament and team info
        const tournament = await getTournamentSignupLimit(pgDb, eventId);
        const teamName = await getTeamName(pgDb, selectedTeamId);

        if (!tournament || !teamName) {
          await interaction.reply({
            content: '❌ Tournament or team not found.',
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        // Load signup form to show modal
        const signupForm = await SignupFormLoader.loadSignupForm(tournament.game_id);
        if (!signupForm) {
          await interaction.reply({
            content: '❌ Could not load signup form. Please try again.',
            flags: MessageFlags.Ephemeral
          });
          return;
        }

        // Create modal - team selection stored in-memory until modal is submitted
        this.pendingTeamSelections.set(interaction.user.id, { eventId, teamId: selectedTeamId });
        const modal = new ModalBuilder()
          .setCustomId(`signup_form_${eventId}`)
          .setTitle(capTitle(`Sign Up - ${teamName}`, 45));

        modal.addComponents(...signupFieldRows(signupForm));
        await interaction.showModal(modal);
      }
    } catch (error) {
      logger.error('Error handling team selection:', error);
      await interaction.reply({
        content: '❌ An error occurred. Please try again.',
        flags: MessageFlags.Ephemeral
      });
    }
  }

  updateSettings(settings: DiscordSettings | null) {
    this.settings = settings;
  }
}