import { Card, Text, Stack, Group, NumberInput, Select, Skeleton, Switch, Button, Alert, Anchor } from '@mantine/core';
import { SettingsSaveButton } from '@/components/SettingsSaveButton';
import { useForm } from '@mantine/form';
import { useEffect, useState } from 'react';
import { IconAdjustments } from '@tabler/icons-react';
import { notificationHelper } from '@/lib/notifications';
import { logger } from '@/lib/logger/client';
import { PageLayout } from '@/components/PageLayout';
import { PageHeader } from '@/components/PageHeader';
import { SessionsCard } from '@/components/settings/sessions-card';
import { formatDateTime } from '@/lib/format-date';
import { ApiError, apiGet, apiPost, apiPut, errorMessage } from '@/lib/api';

interface ApplicationSettings {
  event_duration_minutes?: number;
  match_reminder_minutes?: number;
  player_reminder_minutes?: number;
  log_level?: string;
}

export default function ApplicationSettingsPage() {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [playerReminderValue, setPlayerReminderValue] = useState(2);
  const [playerReminderUnit, setPlayerReminderUnit] = useState('hours');
  const [feedRetentionDays, setFeedRetentionDays] = useState<number>(180);
  const [updateCheckEnabled, setUpdateCheckEnabled] = useState(true);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [latestVersion, setLatestVersion] = useState('');
  const [updateCheckLastRun, setUpdateCheckLastRun] = useState('');
  const [checkingForUpdate, setCheckingForUpdate] = useState(false);

  const minutesToValueUnit = (minutes: number) => {
    if (minutes >= 1440 && minutes % 1440 === 0) {
      return { value: minutes / 1440, unit: 'days' };
    }
    if (minutes >= 60 && minutes % 60 === 0) {
      return { value: minutes / 60, unit: 'hours' };
    }
    return { value: minutes, unit: 'minutes' };
  };

  const valueUnitToMinutes = (value: number, unit: string) => {
    switch (unit) {
      case 'days': return value * 1440;
      case 'hours': return value * 60;
      case 'minutes': return value;
      default: return value;
    }
  };

  const form = useForm<ApplicationSettings>({
    initialValues: {
      event_duration_minutes: 45,
      match_reminder_minutes: 10,
      player_reminder_minutes: 120,
      log_level: 'warning',
    },
  });

  useEffect(() => {
    async function fetchSettings() {
      setLoading(true);
      try {
        const [data, logLevelData, feedData, ucData] = await Promise.all([
          apiGet<{ discord: { event_duration_minutes?: number; match_reminder_minutes?: number; player_reminder_minutes?: number } }>('/api/settings'),
          apiGet<{ log_level?: string }>('/api/settings/log-level').catch(() => null),
          apiGet<{ feed_retention_days?: number }>('/api/settings/feed-retention').catch(() => null),
          apiGet<{ update_check_enabled?: boolean; update_available?: boolean; latest_version?: string; update_check_last_run?: string }>('/api/settings/update-check').catch(() => null),
        ]);

        form.setValues({
          event_duration_minutes: data.discord.event_duration_minutes || 45,
          match_reminder_minutes: data.discord.match_reminder_minutes || 10,
          player_reminder_minutes: data.discord.player_reminder_minutes || 120,
          log_level: logLevelData?.log_level || 'warning',
        });

        const playerReminderDisplay = minutesToValueUnit(data.discord.player_reminder_minutes || 120);
        setPlayerReminderValue(playerReminderDisplay.value);
        setPlayerReminderUnit(playerReminderDisplay.unit);

        if (feedData) setFeedRetentionDays(feedData.feed_retention_days ?? 180);
        if (ucData) {
          setUpdateCheckEnabled(ucData.update_check_enabled ?? true);
          setUpdateAvailable(ucData.update_available ?? false);
          setLatestVersion(ucData.latest_version ?? '');
          setUpdateCheckLastRun(ucData.update_check_last_run ?? '');
        }
      } catch (error) {
        logger.error('Error fetching settings:', error);
      } finally {
        setLoading(false);
      }
    }

    fetchSettings();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSubmit = async (values: ApplicationSettings) => {
    setSaving(true);

    try {
      const playerReminderMinutes = valueUnitToMinutes(playerReminderValue, playerReminderUnit);
      await Promise.all([
        apiPut('/api/settings/discord', {
          event_duration_minutes: values.event_duration_minutes,
          match_reminder_minutes: values.match_reminder_minutes,
          player_reminder_minutes: playerReminderMinutes,
        }),
        apiPut('/api/settings/log-level', { log_level: values.log_level }),
        apiPut('/api/settings/feed-retention', { feed_retention_days: feedRetentionDays }),
        apiPut('/api/settings/update-check', { update_check_enabled: updateCheckEnabled }),
      ]);
      notificationHelper.success({
        title: 'Settings Saved',
        message: 'Application settings saved successfully!'
      });
    } catch (error) {
      logger.error('Error saving application settings:', error);
      notificationHelper.error({
        title: 'Save Failed',
        message: errorMessage(error, 'An error occurred while saving application settings.')
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCheckNow = async () => {
    setCheckingForUpdate(true);
    try {
      try {
        await apiPost('/api/settings/update-check', undefined, 'Could not reach GitHub to check for updates.');
      } catch (error) {
        if (error instanceof ApiError && error.status === 429) {
          notificationHelper.warning({ title: 'Rate Limited', message: 'Wait a moment before checking again.' });
        } else {
          notificationHelper.error({ title: 'Check Failed', message: errorMessage(error, 'Could not reach GitHub to check for updates.') });
        }
        return;
      }
      const ucData = await apiGet<{ update_available?: boolean; latest_version?: string; update_check_last_run?: string }>('/api/settings/update-check');
      setUpdateAvailable(ucData.update_available ?? false);
      setLatestVersion(ucData.latest_version ?? '');
      setUpdateCheckLastRun(ucData.update_check_last_run ?? '');
      if (ucData.update_available) {
        notificationHelper.info({ title: 'Update Available', message: `Version ${ucData.latest_version} is available.` });
      } else {
        notificationHelper.success({ title: 'Up to Date', message: 'MatchExec is up to date.' });
      }
    } catch (error) {
      logger.error('Error checking for update:', error);
      notificationHelper.error({ title: 'Check Failed', message: 'An error occurred.' });
    } finally {
      setCheckingForUpdate(false);
    }
  };

  return (
    <PageLayout narrow>
      <form onSubmit={form.onSubmit(handleSubmit)}>
        <Stack gap="lg">
          <PageHeader
            icon={IconAdjustments}
            title="Application Settings"
            subtitle="Configure general application behavior and timing"
            breadcrumbs={[{ title: 'Settings', href: '/settings' }]}
            docLink="https://docs.matchexec.com/docs/settings/application-settings/"
          />

          <Card shadow="sm" padding="lg" radius="md" withBorder>
            {loading ? (
              <Stack gap="md">
                {Array.from({ length: 3 }).map((_, i) => (
                  <Stack key={i} gap={4}>
                    <Skeleton height={14} width={120} />
                    <Skeleton height={36} />
                  </Stack>
                ))}
              </Stack>
            ) : (
              <Stack gap="md">
                <NumberInput
                  label="Event Duration (per round/map)"
                  placeholder="45"
                  description="Duration in minutes for Discord events"
                  min={5}
                  max={720}
                  {...form.getInputProps('event_duration_minutes')}
                  disabled={loading}
                />
                <NumberInput
                  label="Match Reminder"
                  placeholder="10"
                  description="Minutes before match start to send reminder"
                  min={1}
                  max={1440}
                  {...form.getInputProps('match_reminder_minutes')}
                  disabled={loading}
                />
                <Stack gap="xs">
                  <Text size="sm" fw={500}>Player Reminder</Text>
                  <Text size="xs" c="dimmed">Time before match to send reminders to signed up players</Text>
                  <Group gap="xs" align="flex-end">
                    <NumberInput
                      size="sm"
                      placeholder="2"
                      value={playerReminderValue}
                      onChange={(value) => setPlayerReminderValue(Number(value) || 1)}
                      min={1}
                      max={playerReminderUnit === 'minutes' ? 1440 : playerReminderUnit === 'hours' ? 168 : 7}
                      disabled={loading}
                      style={{ width: 80 }}
                    />
                    <Select
                      size="sm"
                      placeholder="Unit"
                      data={[
                        { value: 'minutes', label: 'Minutes' },
                        { value: 'hours', label: 'Hours' },
                        { value: 'days', label: 'Days' }
                      ]}
                      value={playerReminderUnit}
                      onChange={(selectedUnit) => {
                        if (selectedUnit) {
                          setPlayerReminderUnit(selectedUnit);
                        }
                      }}
                      disabled={loading}
                      style={{ minWidth: 100 }}
                    />
                  </Group>
                </Stack>
              </Stack>
            )}
          </Card>

          <Card shadow="sm" padding="lg" radius="md" withBorder>
            {loading ? (
              <Stack gap="md">
                <Stack gap={4}>
                  <Skeleton height={14} width={120} />
                  <Skeleton height={36} />
                </Stack>
              </Stack>
            ) : (
              <Stack gap="md">
                <div>
                  <Text size="md" fw={600} mb="xs">Activity Feed</Text>
                  <Text size="sm" c="dimmed">Configure how long activity feed events are retained</Text>
                </div>
                <NumberInput
                  label="Retain events for (days)"
                  description="Feed events older than this will be deleted automatically during the daily cleanup. Min 1, max 3650."
                  min={1}
                  max={3650}
                  value={feedRetentionDays}
                  onChange={(value) => setFeedRetentionDays(Number(value) || 180)}
                />
              </Stack>
            )}
          </Card>

          <Card shadow="sm" padding="lg" radius="md" withBorder>
            {loading ? (
              <Stack gap="md">
                <Stack gap={4}><Skeleton height={14} width={120} /><Skeleton height={36} /></Stack>
              </Stack>
            ) : (
              <Stack gap="md">
                <div>
                  <Text size="md" fw={600} mb="xs">Update Checks</Text>
                  <Text size="sm" c="dimmed">Automatically check GitHub for new MatchExec releases</Text>
                </div>

                {updateAvailable && latestVersion && (
                  <Alert color="orange" title={`Version ${latestVersion} is available`}>
                    <Anchor href="/feed" size="sm">View update details on the feed →</Anchor>
                  </Alert>
                )}

                <Switch
                  label="Enable automatic update checks"
                  description="The scheduler checks once daily at 9am UTC"
                  checked={updateCheckEnabled}
                  onChange={(e) => setUpdateCheckEnabled(e.currentTarget.checked)}
                />

                <Group gap="sm" align="center">
                  <Button
                    variant="outline"
                    color="orange"
                    size="sm"
                    loading={checkingForUpdate}
                    onClick={handleCheckNow}
                  >
                    Check Now
                  </Button>
                  {updateCheckLastRun && (
                    <Text size="xs" c="dimmed">
                      Last checked: {formatDateTime(updateCheckLastRun)}
                    </Text>
                  )}
                </Group>
              </Stack>
            )}
          </Card>

          <Card shadow="sm" padding="lg" radius="md" withBorder>
            {loading ? (
              <Stack gap="md">
                <Stack gap={4}>
                  <Skeleton height={14} width={120} />
                  <Skeleton height={36} />
                </Stack>
              </Stack>
            ) : (
              <Stack gap="md">
                <div>
                  <Text size="md" fw={600} mb="xs">Log Level</Text>
                  <Text size="sm" c="dimmed">Control the verbosity of application logs</Text>
                </div>
                <Select
                  label="Log Level"
                  description="Only log messages at or above this level will be displayed"
                  placeholder="Select log level"
                  data={[
                    { value: 'debug', label: 'Debug (Most verbose - all messages)' },
                    { value: 'info', label: 'Info (Informational messages and above)' },
                    { value: 'warning', label: 'Warning (Warnings and errors only) - Default' },
                    { value: 'error', label: 'Error (Errors only)' },
                    { value: 'critical', label: 'Critical (Critical failures only)' }
                  ]}
                  {...form.getInputProps('log_level')}
                  disabled={loading}
                />
              </Stack>
            )}
          </Card>

          <SessionsCard />

          <SettingsSaveButton loading={saving} disabled={loading} />
        </Stack>
      </form>
    </PageLayout>
  );
}
