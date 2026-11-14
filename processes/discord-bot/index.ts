import type { ChatInputCommandInteraction, ButtonInteraction, ModalSubmitInteraction, StringSelectMenuInteraction } from 'discord.js';
import { Client, GatewayIntentBits, MessageFlags, Partials } from 'discord.js';
import { waitForSystemReady } from '../../lib/db/system-status';
import type { DiscordSettings } from '../../shared/types';
import { getVersionInfo } from '../../lib/version-server';
import { logger } from '../../src/lib/logger/server';
import { getAppSetting, setAppSetting } from '../../src/lib/settings';
import { SignupFormLoader } from '../../lib/signup-forms';

// Import our modules
import { VoiceHandler } from './modules/voice-handler';
import { EventHandler } from './modules/event-handler';
import { AnnouncementHandler } from './modules/announcement-handler';
import { SettingsManager } from './modules/settings-manager';
import { QueueProcessor } from './modules/queue-processor';
import { ReminderHandler } from './modules/reminder-handler';
import { InteractionHandler } from './modules/interaction-handler';
import { HealthMonitor } from './modules/health-monitor';
import { ScorecardHandler } from './modules/scorecard-handler';
import { WinnerVoteHandler } from './modules/winner-vote-handler';
import { StatsReportHandler } from './modules/stats-report-handler';
import { SeriesUpdateHandler } from './modules/series-update-handler';
import { VoiceChannelEmptinessMonitor } from './modules/voice-channel-emptiness-monitor';
import { db as pgDb, closeDb, setDefaultPoolMax } from '../../lib/db';
import { requireLeaderLock, type LeaderLock } from '../../lib/db/leader';
import { beginJob, isPaused, startWorkerControl, type WorkerControl } from '../../lib/maintenance';
import { BOT_MAIN_QUEUES, nonOverlapping, QUEUE_NOTIFY_CHANNEL, QueueWakeup } from '../../src/lib/discord-queues';
import { startListener, type Listener } from '../../lib/db/listen';
import { listGames } from '../../src/lib/games';

// Small pool unless PG_POOL_MAX says otherwise (interactions + queue, voice and bot-request ticks); see setDefaultPoolMax in lib/db.
setDefaultPoolMax(5);

class MatchExecBot {
  private client: Client;
  private settings: DiscordSettings | null = null;
  private isReady = false;

  // Module instances
  private voiceHandler: VoiceHandler | null = null;
  private eventHandler: EventHandler | null = null;
  private announcementHandler: AnnouncementHandler | null = null;
  private settingsManager: SettingsManager | null = null;
  private reminderHandler: ReminderHandler | null = null;
  private queueProcessor: QueueProcessor | null = null;
  private interactionHandler: InteractionHandler | null = null;
  private healthMonitor: HealthMonitor | null = null;
  private scorecardHandler: ScorecardHandler | null = null;
  private winnerVoteHandler: WinnerVoteHandler | null = null;
  private statsReportHandler: StatsReportHandler | null = null;
  private seriesUpdateHandler: SeriesUpdateHandler | null = null;
  private voiceChannelEmptinessMonitor: VoiceChannelEmptinessMonitor | null = null;
  private voiceChannelMonitorInterval: ReturnType<typeof setInterval> | null = null;
  private leaderLock: LeaderLock | null = null;
  private workerControl: WorkerControl | null = null;
  // LISTEN on the queue channel: an enqueue wakes the matching loop at once, and while the listener is connected the loops
  // only poll on their slow safety interval (delayed rows: reminders, retries, scheduled posts). Disconnected, they poll
  // on every fast tick as before.
  private queueListener: Listener | null = null;
  private readonly isListening = (): boolean => this.queueListener?.isListening() ?? false;
  private readonly mainWake = new QueueWakeup(15_000, this.isListening);
  private readonly botRequestWake = new QueueWakeup(10_000, this.isListening);
  private readonly voiceWake = new QueueWakeup(15_000, this.isListening);
  private runQueueTick = nonOverlapping(
    async () => { if (await this.queueProcessor?.processAllQueues()) this.mainWake.wake(); }, // found work: poll again next tick
    (error) => logger.error('❌ Error processing queues:', error),
  );
  // Bot requests (voice channel creation, member search) are waited on by API calls such as starting a match, so they
  // get their own loop too and never queue behind slower work in the main tick.
  private runBotRequestTick = nonOverlapping(
    async () => { if (await this.queueProcessor?.processDiscordBotRequests()) this.botRequestWake.wake(); }, // found work: poll again next tick
    (error) => logger.error('❌ Error processing bot requests:', error),
  );
  // Voice announcements play audio (seconds to minutes each), so they get their own loop and never delay the other queues.
  private runVoiceQueueTick = nonOverlapping(
    async () => { if (await this.queueProcessor?.processVoiceAnnouncementQueue()) this.voiceWake.wake(); }, // found work: poll again next tick
    (error) => logger.error('❌ Error processing voice announcement queue:', error),
  );

  constructor() {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.DirectMessages,
        GatewayIntentBits.DirectMessageReactions,
        GatewayIntentBits.MessageContent
      ],
      partials: [Partials.Message, Partials.Channel, Partials.Reaction]
    });

    this.setupEventListeners();
  }

  private setupEventListeners() {
    this.client.once('clientReady', async () => {
      if (!this.client.user) return;
      
      
      // Set bot status to display website and version
      const versionInfo = getVersionInfo();
      const statusText = versionInfo.isDev 
        ? `matchexec.com | ${versionInfo.version}`
        : `matchexec.com | ${versionInfo.version}`;
      
      this.client.user.setPresence({
        activities: [{
          name: statusText,
          type: 4 // ActivityType.Custom
        }],
        status: 'online'
      });
      
      // Register slash commands
      if (this.interactionHandler) {
        try {
          await this.interactionHandler.registerSlashCommands();
        } catch (error) {
          logger.error('❌ Error registering slash commands:', error);
          // Don't crash if slash command registration fails
        }
      }
      
      this.isReady = true;
    });

    // Basic interaction handling (simplified)
    this.client.on('interactionCreate', async (interaction) => {
      if (!this.isReady || !this.settings) return;

      // A backup restore is draining or swapping the data: tell the user instead of failing half way through.
      if (isPaused()) {
        if (interaction.isRepliable()) {
          await interaction.reply({ content: 'MatchExec is restoring a backup right now. Please try again in a minute.', flags: MessageFlags.Ephemeral }).catch(() => undefined);
        }
        return;
      }

      // Counts as in-flight work: a restore waits for the interaction to finish
      const endJob = beginJob();
      try {
        if (interaction.isChatInputCommand()) {
          await this.handleSlashCommand(interaction);
        } else if (interaction.isButton()) {
          await this.handleButtonInteraction(interaction);
        } else if (interaction.isStringSelectMenu()) {
          await this.handleStringSelectMenu(interaction);
        } else if (interaction.isModalSubmit()) {
          await this.handleModalSubmit(interaction);
        }
      } catch (error) {
        logger.error('Error handling interaction:', error);
      } finally {
        endJob();
      }
    });

    this.client.on('messageCreate', async (message) => {
      if (message.author.bot) return;
      if (!message.channel.isDMBased()) return;
      if (!this.scorecardHandler) return;
      if (message.reference?.messageId) {
        await this.scorecardHandler.handleDMReply(message);
      } else if (message.attachments.size > 0) {
        await this.scorecardHandler.handleNonReplyDM(message);
      }
    });

    this.client.on('messageReactionAdd', async (reaction, user) => {
      if (user.bot) return;
      if (!this.winnerVoteHandler) return;
      try {
        if (reaction.partial) await reaction.fetch();
      } catch {
        return;
      }
      await this.winnerVoteHandler.handleReaction(reaction, user);
    });

    process.on('SIGINT', () => this.shutdown());
    process.on('SIGTERM', () => this.shutdown());
    
    // Add global error handlers to prevent crashes
    process.on('uncaughtException', (error) => {
      logger.critical('❌ Uncaught Exception:', error);
      // Don't exit, just log the error
    });

    process.on('unhandledRejection', (reason, promise) => {
      logger.critical('❌ Unhandled Rejection at:', promise, 'reason:', reason);
      // Don't exit, just log the error
    });
  }

  private async checkWelcomeFlowCompleted(): Promise<boolean> {
    try {
      return (await getAppSetting('welcome_flow_completed')) === 'true';
    } catch (error) {
      logger.error('❌ Error checking welcome flow status:', error);
      return false;
    }
  }

  private async preloadSignupForms() {
    try {
      // Get all games from the database
      const games = await listGames(pgDb);

      logger.info(`📋 Pre-loading signup forms for ${games.length} games...`);

      // Pre-load signup forms for all games
      const loadPromises = games.map(async (game) => {
        try {
          await SignupFormLoader.loadSignupForm(game.id);
          logger.debug(`✅ Pre-loaded signup form for: ${game.name}`);
        } catch (error) {
          logger.warning(`⚠️ Failed to pre-load signup form for ${game.name}:`, error);
        }
      });

      await Promise.all(loadPromises);
      logger.info('✅ All signup forms pre-loaded successfully');
    } catch (error) {
      logger.error('❌ Error pre-loading signup forms:', error);
      // Don't crash if pre-loading fails, forms will be loaded on-demand
    }
  }

  private async initialize() {
    try {
      // Wait for database to be ready (migrations should be run separately)
      await waitForSystemReady();

      // Exactly one bot per database: hold a Postgres advisory lock for the life of the process (exits if held)
      this.leaderLock ??= await requireLeaderLock('discord-bot', { log: (message) => logger.critical(message) });

      // Backup restore coordination (plan 6.4): heartbeat into control.workers, pause while a restore runs, reload settings after
      this.workerControl ??= startWorkerControl({
        service: 'bot',
        onResume: async () => {
          logger.info('♻️ Restore finished: reloading Discord settings');
          await this.reloadSettings();
        },
        log: (message, error) => logger.debug(`[worker-control] ${message}`, error),
      });

      // Check if welcome flow is completed
      const welcomeCompleted = await this.checkWelcomeFlowCompleted();
      if (!welcomeCompleted) {
        logger.info('⏳ Welcome flow not completed yet, waiting...');
        return false;
      }

      // Initialize settings manager
      this.settingsManager = new SettingsManager();
      this.settings = await this.settingsManager.loadSettings();

      if (!this.settings?.bot_token) {
        logger.warning('⚠️ Bot token not configured');
        return false;
      }

      // Pre-load signup forms for all games
      await this.preloadSignupForms();

      // Initialize modules
      this.voiceHandler = new VoiceHandler(this.client, this.settings);
      this.eventHandler = new EventHandler(this.client, this.settings);
      this.announcementHandler = new AnnouncementHandler(this.client, this.settings);
      this.reminderHandler = new ReminderHandler(this.client, this.settings);
      this.interactionHandler = new InteractionHandler(
        this.client,
        this.settings,
        this.sendSignupNotification.bind(this)
      );
      this.queueProcessor = new QueueProcessor(
        this.client,
        this.settings,
        this.announcementHandler,
        this.reminderHandler,
        this.eventHandler,
        this.voiceHandler
      );
      this.scorecardHandler = new ScorecardHandler(this.client, this.settings);
      this.queueProcessor.setScorecardHandler(this.scorecardHandler);
      this.winnerVoteHandler = new WinnerVoteHandler(this.client);
      this.queueProcessor.setWinnerVoteHandler(this.winnerVoteHandler);
      this.scorecardHandler.setWinnerVoteHandler(this.winnerVoteHandler);
      this.statsReportHandler = new StatsReportHandler(this.client);
      this.queueProcessor.setStatsReportHandler(this.statsReportHandler);
      this.seriesUpdateHandler = new SeriesUpdateHandler(this.client, this.settings);
      this.queueProcessor.setSeriesUpdateHandler(this.seriesUpdateHandler);
      this.healthMonitor = new HealthMonitor(this.announcementHandler);
      this.voiceChannelEmptinessMonitor = new VoiceChannelEmptinessMonitor(this.client);


      // Start periodic tasks
      this.startPeriodicTasks();

      // Send initial heartbeat
      try {
        const now = new Date().toISOString();
        await setAppSetting('discord_bot_last_heartbeat', now);
        logger.debug('💓 Initial Discord bot heartbeat sent');
      } catch (error) {
        logger.error('Failed to send initial Discord bot heartbeat:', error);
      }

      return true;

    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      const errorStack = error instanceof Error ? error.stack : undefined;
      logger.error('❌ Failed to initialize bot:', { message: errorMessage, stack: errorStack });
      return false;
    }
  }

  private async reloadSettings() {
    if (!this.settingsManager) return;
    const newSettings = await this.settingsManager.loadSettings();
    if (newSettings) {
      this.settings = newSettings;
      this.voiceHandler?.updateSettings(newSettings);
      this.eventHandler?.updateSettings(newSettings);
      this.announcementHandler?.updateSettings(newSettings);
      this.reminderHandler?.updateSettings(newSettings);
      this.seriesUpdateHandler?.updateSettings(newSettings);
      this.interactionHandler?.updateSettings(newSettings);
      this.queueProcessor?.updateSettings(newSettings);
      this.queueProcessor?.updateVoiceHandler(this.voiceHandler);
      this.scorecardHandler?.updateSettings(newSettings);
    }
  }

  private startPeriodicTasks() {
    // Settings reload every 30 seconds
    setInterval(async () => {
      if (isPaused()) return;
      await this.reloadSettings();
    }, 30000);

    // Discord bot heartbeat every 5 minutes
    setInterval(async () => {
      if (this.isReady && !isPaused()) {
        try {
          const now = new Date().toISOString();
          await setAppSetting('discord_bot_last_heartbeat', now);
          logger.debug('💓 Discord bot heartbeat sent');
        } catch (error) {
          logger.error('Failed to persist Discord bot heartbeat:', error);
        }
      }
    }, 300000);

    this.queueListener ??= startListener(QUEUE_NOTIFY_CHANNEL, (queue) => this.onQueueNotify(queue), {
      log: (message, error) => logger.warning(`[queue-listener] ${message}`, error ?? ''),
    });

    // Queue loops. With the listener connected most ticks are a no-op in memory (see QueueWakeup).
    setInterval(async () => {
      await this.processQueues();
    }, 3000);
    setInterval(async () => {
      await this.processVoiceQueue();
    }, 3000);
    setInterval(async () => {
      await this.processBotRequests();
    }, 1000);

    // Check for empty auto-created voice channels every minute
    this.voiceChannelMonitorInterval = setInterval(async () => {
      await this.processVoiceChannelEmptiness();
    }, 60000);

    // Start health monitoring
    if (this.healthMonitor) {
      this.healthMonitor.start();
    }
  }

  /** A queue notification (payload = queue name, `*` after the listener (re)connected): wake the loop that owns it. */
  private onQueueNotify(queue: string) {
    const all = queue === '*';
    if (all || queue === 'botRequest') { this.botRequestWake.wake(); void this.processBotRequests(); }
    if (all || queue === 'voiceAnnouncement') { this.voiceWake.wake(); void this.processVoiceQueue(); }
    if (all || (BOT_MAIN_QUEUES as readonly string[]).includes(queue)) { this.mainWake.wake(); void this.processQueues(); }
  }

  /** Run `tick` when `wake` allows a poll; a tick skipped because the previous one is still running keeps the wake-up. */
  private async gatedTick(wake: QueueWakeup, tick: () => Promise<boolean>) {
    if (!this.queueProcessor || !this.isReady) return;
    if (!wake.take()) return;
    if (!(await tick())) wake.retry();
  }

  // Process all queues using the QueueProcessor. A tick never starts while the previous one is still running; errors
  // never crash the bot.
  private async processQueues() {
    await this.gatedTick(this.mainWake, this.runQueueTick);
  }

  // Bot requests run independently of processQueues (see runBotRequestTick)
  private async processBotRequests() {
    await this.gatedTick(this.botRequestWake, this.runBotRequestTick);
  }

  // Voice announcements run independently of processQueues (see runVoiceQueueTick)
  private async processVoiceQueue() {
    await this.gatedTick(this.voiceWake, this.runVoiceQueueTick);
  }

  private async processVoiceChannelEmptiness() {
    if (!this.voiceChannelEmptinessMonitor || !this.isReady || isPaused()) return;

    try {
      await this.voiceChannelEmptinessMonitor.runCheck();
    } catch (error) {
      logger.error('❌ Error processing voice channel emptiness monitor:', error);
    }
  }

  // Interaction handlers - delegate to InteractionHandler module
  private async handleSlashCommand(interaction: ChatInputCommandInteraction) {
    if (this.interactionHandler) {
      await this.interactionHandler.handleSlashCommand(interaction);
    }
  }

  private async handleButtonInteraction(interaction: ButtonInteraction) {
    if (this.interactionHandler) {
      await this.interactionHandler.handleButtonInteraction(interaction);
    }
  }

  private async handleModalSubmit(interaction: ModalSubmitInteraction) {
    if (this.interactionHandler) {
      await this.interactionHandler.handleModalSubmit(interaction);
    }
  }

  private async handleStringSelectMenu(interaction: StringSelectMenuInteraction) {
    if (this.interactionHandler) {
      await this.interactionHandler.handleStringSelectMenu(interaction);
    }
  }

  // Signup notification method for InteractionHandler
  private async sendSignupNotification(eventId: string, signupInfo: {
    username: string;
    discordUserId: string;
    signupData: {[key: string]: string};
    participantCount: number;
  }) {
    try {
      if (this.reminderHandler) {
        // Use reminder handler to send signup notifications
        await this.reminderHandler.sendSignupNotification(eventId, signupInfo);
      }
    } catch (error) {
      logger.error('❌ Error sending signup notification:', error);
    }
  }

  // Public API methods for external use
  async testVoiceLineForUser(userId: string, voiceId?: string) {
    if (!this.voiceHandler) {
      return { success: false, message: 'Voice handler not initialized' };
    }
    return await this.voiceHandler.testVoiceLineForUser(userId, voiceId);
  }

  async postEventAnnouncement(eventData: {
    id: string;
    name: string;
    description: string;
    game_id: string;
    type: 'competitive' | 'casual';
    maps?: string[];
    max_participants: number;
    guild_id: string;
    livestream_link?: string;
    event_image_url?: string;
    start_date?: string;
  }) {
    if (!this.announcementHandler) {
      return false;
    }
    return await this.announcementHandler.postEventAnnouncement(eventData);
  }

  private async shutdown() {
    logger.info('🛑 Discord bot shutting down gracefully...');

    if (this.voiceChannelMonitorInterval) {
      clearInterval(this.voiceChannelMonitorInterval);
      this.voiceChannelMonitorInterval = null;
    }

    if (this.healthMonitor) {
      this.healthMonitor.stop();
    }

    if (this.voiceHandler) {
      await this.voiceHandler.disconnectFromAllVoiceChannels();
    }

    if (this.client) {
      this.client.destroy();
    }

    await this.queueListener?.stop();
    await this.workerControl?.stop();
    await this.leaderLock?.release();

    // Close database connection
    try {
      await closeDb();
      logger.info('✅ Database connection closed');
    } catch (error) {
      logger.error('Error closing database connection:', error);
    }

    logger.info('✅ Discord bot shutdown complete');
    process.exit(0);
  }

  async start() {
    // Initialize database and settings first
    let initialized = await this.initialize();

    // Wait for welcome flow to complete instead of exiting
    while (!initialized) {
      logger.info('⏸️  Waiting for welcome flow to be completed...');
      logger.info('💡 Complete the setup wizard at the web interface to activate the bot');

      // Wait 30 seconds before checking again
      await new Promise(resolve => setTimeout(resolve, 30000));

      // Try to initialize again
      initialized = await this.initialize();
    }

    // Keep trying to log in — handles invalid/expired tokens without crash-looping
    while (true) {
      if (!this.settings?.bot_token) {
        logger.error('❌ No bot token available, cannot start bot');
        logger.info('💡 Configure Discord settings in the web interface');
        process.exit(0);
      }

      try {
        await this.client.login(this.settings.bot_token);
        logger.info('✅ Discord bot successfully connected');
        break;
      } catch (error) {
        const isTokenInvalid = (error as { code?: string }).code === 'TokenInvalid';

        if (isTokenInvalid) {
          logger.error('❌ Invalid Discord bot token - please update your bot token in the web settings');
          logger.info('💡 The bot will retry in 30 seconds');
          await new Promise(resolve => setTimeout(resolve, 30000));
          this.settings = await this.settingsManager!.loadSettings();
        } else {
          logger.error('❌ Failed to login to Discord:', error);
          process.exit(1);
        }
      }
    }
  }
}

// Create and start the bot
const bot = new MatchExecBot();

// Initialize database and start the bot
(async () => {
  try {
    await bot.start();
  } catch (error) {
    logger.critical('❌ Failed to start Discord bot:', error);
    logger.critical('Full error:', error);
    process.exit(1);
  }
})();

// Export bot instance and methods for external use
export default bot;
export const testVoiceLineForUser = async (userId: string, voiceId?: string) => {
  return await bot.testVoiceLineForUser(userId, voiceId);
};

export const postEventAnnouncement = async (eventData: {
  id: string;
  name: string;
  description: string;
  game_id: string;
  type: 'competitive' | 'casual';
  maps?: string[];
  max_participants: number;
  guild_id: string;
  livestream_link?: string;
  event_image_url?: string;
  start_date?: string;
}) => {
  return await bot.postEventAnnouncement(eventData);
};