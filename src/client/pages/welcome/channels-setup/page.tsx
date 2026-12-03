import { useState, useEffect, useCallback } from 'react';
import { Text, Button, Stack, Group, ActionIcon, Modal, Checkbox, TextInput, Badge, Box, Divider, SimpleGrid, ThemeIcon } from '@mantine/core';
import { CtaBar, SectionTitle, StatTile, StepHero, WelcomeCard } from '../welcome-parts';
import { useForm } from '@mantine/form';
import { modals } from '@mantine/modals';
import {
  IconPlus, IconSettings, IconTrash, IconMicrophone, IconArrowLeft, IconSparkles, IconHash,
} from '@tabler/icons-react';
import { logger } from '@/lib/logger/client';
import { showSuccess, showError } from '@/lib/notifications';
import { discordIdError } from '@/shared/discord-ids';
import { apiDelete, apiGet, apiPost, apiPut, errorMessage } from '@/lib/api';
import welcomeClasses from '../welcome.module.css';

interface DiscordChannel {
  id: string;
  discord_channel_id: string;
  channel_name?: string;
  channel_type: 'text' | 'voice';
  send_announcements?: boolean;
  send_reminders?: boolean;
  send_match_start?: boolean;
  send_signup_updates?: boolean;
  send_health_alerts?: boolean;
  send_series_updates?: boolean;
}

interface CreateChannelForm {
  discord_channel_id: string;
  send_announcements: boolean;
  send_reminders: boolean;
  send_match_start: boolean;
  send_signup_updates: boolean;
  send_health_alerts: boolean;
  send_series_updates: boolean;
}

interface ChannelEditData {
  send_announcements: boolean;
  send_reminders: boolean;
  send_match_start: boolean;
  send_signup_updates: boolean;
  send_health_alerts: boolean;
  send_series_updates: boolean;
}

/** Theme colours of the confetti pieces. */
const CONFETTI_COLORS = ['violet.6', 'violet.3', 'gold.6', 'green.4', 'blue.4', 'pink.4', 'violet.4'];

/** Confetti burst from the bottom centre; the animation lives in welcome.module.css (.confettiPiece). */
function fireConfetti() {
  const container = document.createElement('div');
  container.className = welcomeClasses.confetti;
  document.body.appendChild(container);

  for (let i = 0; i < 80; i++) {
    const piece = document.createElement('div');
    const [name, shade] = CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)].split('.');
    const w = 6 + Math.random() * 6;
    const h = Math.random() < 0.5 ? w : w * 2;
    piece.className = welcomeClasses.confettiPiece;
    Object.assign(piece.style, {
      left: `${45 + Math.random() * 10}%`,
      width: `${w}px`,
      height: `${h}px`,
      background: `var(--mantine-color-${name}-${shade})`,
      borderRadius: Math.random() < 0.5 ? '50%' : '2px',
      animationDelay: `${Math.random() * 0.25}s`,
    });
    piece.style.setProperty('--tx', `${(Math.random() - 0.5) * 240}vw`);
    piece.style.setProperty('--ty', `${-(40 + Math.random() * 60)}vh`);
    piece.style.setProperty('--rot', `${(Math.random() - 0.5) * 900}deg`);
    container.appendChild(piece);
  }

  setTimeout(() => container.remove(), 2200);
}

export default function ChannelsSetupPage() {
  const [channels, setChannels] = useState<DiscordChannel[]>([]);
  const [voiceCategoryId, setVoiceCategoryId] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createLoading, setCreateLoading] = useState(false);
  const [editModalOpened, setEditModalOpened] = useState(false);
  const [selectedChannel, setSelectedChannel] = useState<DiscordChannel | null>(null);
  const [editData, setEditData] = useState<ChannelEditData>({
    send_announcements: false, send_reminders: false,
    send_match_start: false, send_signup_updates: false, send_health_alerts: false, send_series_updates: false,
  });

  const createForm = useForm<CreateChannelForm>({
    initialValues: {
      discord_channel_id: '', send_announcements: false, send_reminders: false,
      send_match_start: false, send_signup_updates: false, send_health_alerts: false, send_series_updates: false,
    },
    validate: {
      discord_channel_id: (v) => discordIdError(v, 'Channel ID', true),
    },
  });

  const fetchChannels = useCallback(async () => {
    try {
      setChannels(await apiGet<DiscordChannel[]>('/api/channels'));
    } catch (err) {
      logger.error('Error fetching channels:', err);
    }
  }, []);

  const fetchVoiceCategoryId = useCallback(async () => {
    try {
      const data = await apiGet<{ voice_channel_category_id?: string }>('/api/settings/discord');
      setVoiceCategoryId(data.voice_channel_category_id || '');
    } catch (err) {
      logger.error('Error fetching voice category ID:', err);
    }
  }, []);

  useEffect(() => {
    fetchChannels();
    fetchVoiceCategoryId();
  }, [fetchChannels, fetchVoiceCategoryId]);

  const saveVoiceCategoryId = async () => {
    const idError = discordIdError(voiceCategoryId, 'Voice channel category ID');
    if (idError) {
      showError(idError);
      return;
    }
    setSavingCategory(true);
    try {
      await apiPut('/api/settings/discord', { voice_channel_category_id: voiceCategoryId }, 'Failed to save voice channel category');
      showSuccess('Voice channel category saved!');
    } catch (err) {
      logger.error('Error saving voice category ID:', err);
      showError(errorMessage(err, 'An error occurred while saving'));
    } finally {
      setSavingCategory(false);
    }
  };

  const handleFinish = async () => {
    fireConfetti();
    try {
      await apiPut('/api/welcome-flow', { setupType: 'get_started' });
      setTimeout(() => { window.location.href = '/'; }, 800);
    } catch (err) {
      logger.error('Error completing welcome flow:', err);
    }
  };

  const handleCreateChannel = async () => {
    const validation = createForm.validate();
    if (validation.hasErrors) return;
    if (!createForm.values.send_announcements && !createForm.values.send_reminders && !createForm.values.send_match_start
      && !createForm.values.send_signup_updates && !createForm.values.send_health_alerts
      && !createForm.values.send_series_updates) {
      showError('Pick at least one notification type for this channel');
      return;
    }
    setCreateLoading(true);
    try {
      await apiPost('/api/channels', { ...createForm.values, channel_type: 'text' }, 'Failed to create channel');
      showSuccess('Channel added!');
      setShowCreateForm(false);
      createForm.reset();
      await fetchChannels();
    } catch (err) {
      logger.error('Error creating channel:', err);
      showError(errorMessage(err, 'An error occurred while creating the channel'));
    } finally {
      setCreateLoading(false);
    }
  };

  const handleEditChannel = (channel: DiscordChannel) => {
    setSelectedChannel(channel);
    setEditData({
      send_announcements: channel.send_announcements || false,
      send_reminders: channel.send_reminders || false,
      send_match_start: channel.send_match_start || false,
      send_signup_updates: channel.send_signup_updates || false,
      send_health_alerts: channel.send_health_alerts || false,
      send_series_updates: channel.send_series_updates || false,
    });
    setEditModalOpened(true);
  };

  const handleSaveNotifications = async () => {
    if (!selectedChannel) return;
    try {
      await apiPut(`/api/channels/${selectedChannel.id}`, editData, 'Failed to update notification settings');
      showSuccess('Notification settings updated!');
      setEditModalOpened(false);
      setSelectedChannel(null);
      await fetchChannels();
    } catch (err) {
      logger.error('Error updating notifications:', err);
      showError(errorMessage(err, 'An error occurred while updating settings'));
    }
  };

  const handleDeleteChannel = (channelId: string, channelName?: string) => {
    modals.openConfirmModal({
      title: 'Delete Channel',
      children: <Text size="sm">Are you sure you want to delete {channelName || 'this channel'}? This action cannot be undone.</Text>,
      labels: { confirm: 'Delete', cancel: 'Cancel' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        try {
          await apiDelete(`/api/channels/${channelId}`, undefined, 'Failed to delete channel');
          showSuccess('Channel deleted!');
          await fetchChannels();
        } catch (err) {
          logger.error('Error deleting channel:', err);
          showError(errorMessage(err, 'An error occurred while deleting the channel'));
        }
      },
    });
  };

  const textChannels = channels.filter((ch) => ch.channel_type === 'text');

  const notifCoverage = [
    textChannels.some((ch) => ch.send_announcements),
    textChannels.some((ch) => ch.send_reminders),
    textChannels.some((ch) => ch.send_match_start),
    textChannels.some((ch) => ch.send_signup_updates),
    textChannels.some((ch) => ch.send_health_alerts),
    textChannels.some((ch) => ch.send_series_updates),
  ].filter(Boolean).length;

  const FLAG_LABELS: Record<string, string> = {
    send_announcements: 'Announcements',
    send_reminders: 'Reminders',
    send_match_start: 'Live Updates',
    send_signup_updates: 'Signups',
    send_health_alerts: 'Health',
    send_series_updates: 'Series',
  };

  return (
    <Stack gap={20}>

      <StepHero
        num="03"
        eyebrow="Channels"
        title="Where do matches go?"
        lede="Pick the channels for announcements, scores, and alerts. Voice channels are created on the fly."
      />

      <SimpleGrid cols={3} spacing={10}>
        <StatTile value={textChannels.length} label="Channels added" />
        <StatTile value={notifCoverage} label="Categories" />
        <StatTile value={voiceCategoryId ? 'Set' : 'None'} label="Voice category" color="green.4" />
      </SimpleGrid>

      {/* Channels section */}
      <Stack gap={10}>
        <Group justify="space-between" mb={4}>
          <SectionTitle icon={<IconHash size={16} />}>Text channels</SectionTitle>
          {!showCreateForm && (
            <Button
              size="xs"
              leftSection={<IconPlus size={14} />}
              variant="gradient"
              onClick={() => { setShowCreateForm(true); createForm.reset(); }}
            >
              Add Channel
            </Button>
          )}
        </Group>

        {/* Create form */}
        {showCreateForm && (
          <WelcomeCard highlight pt={16} px={18} pb={18}>
            <Stack gap="md">
              <TextInput
                label="Discord Channel ID"
                placeholder="123456789012345678"
                description='Right-click the channel in Discord → "Copy ID"'
                {...createForm.getInputProps('discord_channel_id')}
              />
              <Box>
                <Text size="sm" fw={600} mb="xs">Notifications</Text>
                <Stack gap="xs">
                  <Checkbox label="Match Announcements" {...createForm.getInputProps('send_announcements', { type: 'checkbox' })} />
                  <Checkbox label="Match Reminders" {...createForm.getInputProps('send_reminders', { type: 'checkbox' })} />
                  <Checkbox label="Live Updates" {...createForm.getInputProps('send_match_start', { type: 'checkbox' })} />
                  <Checkbox label="Signup Updates" {...createForm.getInputProps('send_signup_updates', { type: 'checkbox' })} />
                  <Checkbox label="Health Alerts" {...createForm.getInputProps('send_health_alerts', { type: 'checkbox' })} />
                  <Checkbox label="Series Updates" {...createForm.getInputProps('send_series_updates', { type: 'checkbox' })} />
                </Stack>
              </Box>
              <Group justify="space-between">
                <Button variant="subtle" size="sm" onClick={() => setShowCreateForm(false)} c="dimmed">
                  Cancel
                </Button>
                <Button
                  size="sm"
                  loading={createLoading}
                  variant="gradient"
                  onClick={handleCreateChannel}
                >
                  Add Channel
                </Button>
              </Group>
            </Stack>
          </WelcomeCard>
        )}

        {/* Channel list */}
        {textChannels.length === 0 && !showCreateForm ? (
          <WelcomeCard empty py={28} px={18}>
            <Text ta="center" c="dimmed" fz={14}>No channels added yet. Add a text channel to receive match notifications.</Text>
          </WelcomeCard>
        ) : (
          textChannels.map((channel) => {
            const flags = (Object.keys(FLAG_LABELS) as (keyof typeof FLAG_LABELS)[]).filter(
              (k) => channel[k as keyof DiscordChannel]
            );
            return (
              <WelcomeCard key={channel.id} className={welcomeClasses.channelRow}>
                <Box className={welcomeClasses.channelStripe} />
                <Stack gap={12} py={14} px={18}>
                  <Group gap={12} wrap="nowrap">
                    <ThemeIcon size={36} radius="md" variant="light" color="violet" ff="heading" fw={800} fz={18} className={welcomeClasses.numBadge}>#</ThemeIcon>
                    <Box flex={1}>
                      <Text fw={700} fz={15}>{channel.channel_name || `Channel ${channel.discord_channel_id}`}</Text>
                      <Text ff="monospace" fz={11} c="dimmed" mt={1}>ID · {channel.discord_channel_id}</Text>
                    </Box>
                    <Group gap={6}>
                      <ActionIcon variant="subtle" size="sm" onClick={() => handleEditChannel(channel)}>
                        <IconSettings size={15} />
                      </ActionIcon>
                      <ActionIcon variant="subtle" color="red" size="sm" onClick={() => handleDeleteChannel(channel.id, channel.channel_name)}>
                        <IconTrash size={15} />
                      </ActionIcon>
                    </Group>
                  </Group>
                  {flags.length > 0 && (
                    <Group gap={6}>
                      {flags.map((f) => (
                        <Badge key={f} variant="light" color="violet" radius="xl" tt="none">{FLAG_LABELS[f]}</Badge>
                      ))}
                    </Group>
                  )}
                </Stack>
              </WelcomeCard>
            );
          })
        )}
      </Stack>

      {/* Voice category divider */}
      <Group gap={12} wrap="nowrap">
        <SectionTitle icon={<IconMicrophone size={16} />}>Voice category</SectionTitle>
        <Divider flex={1} />
      </Group>

      {/* Voice category */}
      <WelcomeCard p={18}>
        <Badge variant="light" color="gray" size="sm" fw={600} mb={6}>Optional</Badge>
        <Text c="dimmed" fz={13} mb={12}>
          Match voice channels are auto-created inside this category.
        </Text>
        <Group gap={10} align="flex-start" wrap="nowrap">
          <TextInput
            placeholder="Discord category ID"
            value={voiceCategoryId}
            onChange={(e) => setVoiceCategoryId(e.target.value)}
            error={voiceCategoryId && !/^\d{17,19}$/.test(voiceCategoryId) ? 'Invalid format' : null}
            flex={1}
          />
          <Button
            variant="outline"
            onClick={saveVoiceCategoryId}
            loading={savingCategory}
            disabled={!voiceCategoryId || !/^\d{17,19}$/.test(voiceCategoryId)}
            color="violet.4"
          >
            Save
          </Button>
        </Group>
      </WelcomeCard>

      {/* CTA bar */}
      <CtaBar
        left={<Button variant="subtle" leftSection={<IconArrowLeft size={16} />} onClick={() => window.history.back()} c="dimmed">Back</Button>}
        right={(
          <Button size="lg" variant="gradient" className={welcomeClasses.glow} leftSection={<IconSparkles size={16} />} onClick={handleFinish}>
            Launch MatchExec
          </Button>
        )}
      />

      {/* Edit modal */}
      <Modal
        opened={editModalOpened}
        onClose={() => { setEditModalOpened(false); setSelectedChannel(null); }}
        title={`Edit ${selectedChannel?.channel_name || 'channel'} notifications`}
        size="md"
        zIndex={1001}
      >
        <Stack gap="md">
          <Stack gap="sm">
            <Checkbox label="Match Announcements" description="New match announcements" checked={editData.send_announcements} onChange={(e) => setEditData((d) => ({ ...d, send_announcements: e.target.checked }))} />
            <Checkbox label="Match Reminders" description="Match start reminders" checked={editData.send_reminders} onChange={(e) => setEditData((d) => ({ ...d, send_reminders: e.target.checked }))} />
            <Checkbox label="Live Updates" description="Live match scores and updates" checked={editData.send_match_start} onChange={(e) => setEditData((d) => ({ ...d, send_match_start: e.target.checked }))} />
            <Checkbox label="Signup Updates" description="Player sign-up and leave events" checked={editData.send_signup_updates} onChange={(e) => setEditData((d) => ({ ...d, send_signup_updates: e.target.checked }))} />
            <Checkbox label="Health Alerts" description="System health and error alerts" checked={editData.send_health_alerts} onChange={(e) => setEditData((d) => ({ ...d, send_health_alerts: e.target.checked }))} />
            <Checkbox label="Series Updates" description="Weekly schedules and standings for seasons" checked={editData.send_series_updates} onChange={(e) => setEditData((d) => ({ ...d, send_series_updates: e.target.checked }))} />
          </Stack>
          <Group justify="flex-end" mt="sm">
            <Button variant="subtle" onClick={() => { setEditModalOpened(false); setSelectedChannel(null); }}>Cancel</Button>
            <Button onClick={handleSaveNotifications}>Save Settings</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
