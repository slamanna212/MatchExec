import { Card, Text, Stack, Group, Grid, NumberInput, Skeleton, Switch, Badge, ThemeIcon, Box, UnstyledButton } from '@mantine/core';
import { SettingsSaveButton } from '@/components/SettingsSaveButton';
import { useForm } from '@mantine/form';
import { useEffect, useState } from 'react';
import { IconVolume, IconCrown, IconPlayFootball, IconRadio, IconMicrophone, IconMicrophone2, IconCheck } from '@tabler/icons-react';
import { notificationHelper } from '@/lib/notifications';
import { logger } from '@/lib/logger/client';
import { PageLayout } from '@/components/PageLayout';
import { PageHeader } from '@/components/PageHeader';
import { DEFAULT_ANNOUNCER_VOICE, DEFAULT_MATCH_START_DELAY_SECONDS } from '@/shared/announcer';
import { apiGet, apiPut, errorMessage } from '@/lib/api';
import { LiveDot } from '@/components/shared/LiveDot';
import classes from './announcer.module.css';

interface AnnouncerSettings {
  announcer_voice?: string;
  voice_announcements_enabled?: boolean;
  match_start_delay_seconds?: number;
}

interface Voice {
  id: string;
  name: string;
}

const VOICE_META: Record<string, { icon: React.ComponentType<{ size: number | string }>; color: string; description: string }> = {
  'aria': {
    icon: IconCrown,
    color: 'violet',
    description: 'Neutral, professional stadium presence',
  },
  'british-football': {
    icon: IconPlayFootball,
    color: 'green',
    description: 'High-energy Premier League commentary',
  },
  'london-radio': {
    icon: IconRadio,
    color: 'blue',
    description: 'Smooth BBC broadcast delivery',
  },
  'wrestling-announcer': {
    icon: IconMicrophone2,
    color: 'orange',
    description: 'Over-the-top WWE arena hype',
  },
};

export default function AnnouncerSettingsPage() {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [availableVoices, setAvailableVoices] = useState<Voice[]>([]);

  const form = useForm<AnnouncerSettings>({
    initialValues: {
      announcer_voice: DEFAULT_ANNOUNCER_VOICE,
      voice_announcements_enabled: false,
      match_start_delay_seconds: DEFAULT_MATCH_START_DELAY_SECONDS,
    },
  });

  useEffect(() => {
    async function fetchSettings() {
      setLoading(true);
      try {
        const data = await apiGet<{ voices: Array<{ id: string; name: string }>; announcer: AnnouncerSettings }>('/api/settings');
        setAvailableVoices(data.voices.map((voice: {id: string; name: string}) => ({
          id: voice.id,
          name: voice.name
        })));
        form.setValues(data.announcer);
      } catch (error) {
        logger.error('Error fetching settings:', error);
      } finally {
        setLoading(false);
      }
    }

    fetchSettings();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = async (values: AnnouncerSettings) => {
    setSaving(true);

    try {
      await apiPut('/api/settings/announcer', values, 'Failed to save announcer settings.');
      notificationHelper.success({
        title: 'Settings Saved',
        message: 'Announcer settings saved successfully!'
      });
      form.setValues(await apiGet<AnnouncerSettings>('/api/settings/announcer'));
    } catch (error) {
      logger.error('Error saving announcer settings:', error);
      notificationHelper.error({
        title: 'Save Failed',
        message: errorMessage(error, 'An error occurred while saving announcer settings.')
      });
    } finally {
      setSaving(false);
    }
  };

  const isEnabled = form.values.voice_announcements_enabled;

  return (
    <PageLayout narrow>
      <form onSubmit={form.onSubmit(handleSubmit)}>
        <Stack gap="lg">
          <PageHeader
            icon={IconVolume}
            title="Announcer Settings"
            subtitle="Configure voice announcements for matches"
            breadcrumbs={[{ title: 'Settings', href: '/settings' }]}
            docLink="https://docs.matchexec.com/docs/settings/announcer-settings/"
          />

          {/* Card 1: Voice Control toggle */}
          <Card shadow="sm" padding="lg" radius="md" withBorder>
            {loading ? (
              <Stack gap={4}>
                <Skeleton height={14} width={160} />
                <Skeleton height={28} width={80} />
              </Stack>
            ) : (
              <Group justify="space-between" align="center">
                <Switch
                  color="violet"
                  label="Voice Announcements"
                  description="Enable voice announcements in Discord voice channels"
                  styles={{ body: { alignItems: 'center' } }}
                  {...form.getInputProps('voice_announcements_enabled', { type: 'checkbox' })}
                  disabled={loading}
                />
                {isEnabled && (
                  <Badge color="red" variant="filled" size="md" style={{ flexShrink: 0 }}>
                    <LiveDot />
                    ON AIR
                  </Badge>
                )}
              </Group>
            )}
          </Card>

          {/* Card 2: Announcement Timing (conditional) */}
          {!loading && isEnabled && (
            <Card shadow="sm" padding="lg" radius="md" withBorder>
              <Stack gap="md">
                <Box>
                  <Text size="md" fw={600} mb={2}>Announcement Timing</Text>
                  <Text size="sm" c="dimmed">Control when the announcer speaks after a match begins</Text>
                </Box>
                <NumberInput
                  label="Match Start Delay"
                  description="Seconds between match start and the announcer's opening message"
                  min={0}
                  max={300}
                  suffix=" sec"
                  {...form.getInputProps('match_start_delay_seconds')}
                  disabled={loading}
                />
              </Stack>
            </Card>
          )}

          {/* Voice Selection (conditional) — no outer card, sits directly on page */}
          {!loading && isEnabled && (
            <Stack gap="md">
              <Box>
                <Text size="md" fw={600} mb={2}>Announcer Voice</Text>
                <Text size="sm" c="dimmed">Choose the personality for match announcements</Text>
              </Box>

              <Grid>
                {availableVoices.map((voice) => {
                    const meta = VOICE_META[voice.id] ?? { icon: IconMicrophone, color: 'gray', description: '' };
                    const { icon: IconComponent, color, description } = meta;
                    const selected = form.values.announcer_voice === voice.id;

                    return (
                      <Grid.Col span={{ base: 12, sm: 6 }} key={voice.id}>
                        <UnstyledButton
                          w="100%"
                          className={classes.voice}
                          data-selected={selected || undefined}
                          aria-pressed={selected}
                          style={{ '--voice-color': `var(--mantine-color-${color}-5)` }}
                          onClick={() => form.setFieldValue('announcer_voice', voice.id)}
                        >
                          {selected && (
                            <ThemeIcon
                              size={24}
                              radius="xl"
                              color={color}
                              variant="filled"
                              className={classes.check}
                            >
                              <IconCheck size={14} />
                            </ThemeIcon>
                          )}

                          <Stack gap="xs" align="flex-start">
                            <ThemeIcon size={52} radius="xl" color={color} variant="light">
                              <IconComponent size={28} />
                            </ThemeIcon>
                            <Text size="md" fw={700}>{voice.name}</Text>
                            <Text size="xs" c="dimmed">{description}</Text>
                          </Stack>
                        </UnstyledButton>
                      </Grid.Col>
                    );
                  })}
              </Grid>
            </Stack>
          )}

          {/* Loading skeleton for conditional cards */}
          {loading && (
            <>
              <Card shadow="sm" padding="lg" radius="md" withBorder>
                <Stack gap="md">
                  <Stack gap={4}>
                    <Skeleton height={14} width={160} />
                    <Skeleton height={12} width={260} />
                  </Stack>
                  <Skeleton height={36} />
                </Stack>
              </Card>
              <Card shadow="sm" padding="lg" radius="md" withBorder>
                <Stack gap="md">
                  <Stack gap={4}>
                    <Skeleton height={14} width={120} />
                    <Skeleton height={12} width={220} />
                  </Stack>
                  <Grid>
                    {Array.from({ length: 4 }).map((_, i) => (
                      <Grid.Col span={{ base: 12, sm: 6 }} key={i}>
                        <Skeleton height={130} radius="md" />
                      </Grid.Col>
                    ))}
                  </Grid>
                </Stack>
              </Card>
            </>
          )}

          <SettingsSaveButton loading={saving} disabled={loading} />
        </Stack>
      </form>
    </PageLayout>
  );
}
