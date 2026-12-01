import type { JSX } from 'react';
import { Card, Group, Badge, Text, Stack } from '@mantine/core';
import { getReminderStatusColor, formatReminderStatus } from './helpers';
import { formatDateTime } from '@/lib/format-date';


interface ReminderTimeSectionProps {
  reminder: ReminderData;
  showDescription: boolean;
}

function ReminderTimeSection({ reminder, showDescription }: ReminderTimeSectionProps) {
  const isTimedAnnouncement = reminder.type === 'timed_announcement';
  const timeLabel = showDescription && isTimedAnnouncement ? 'Announcement Time' : 'Reminder Time';
  const showReminderTime = reminder.reminder_time && reminder.reminder_time !== 'N/A';
  const sentTimestamp = reminder.sent_at || reminder.processed_at || '';

  return (
    <>
      {showReminderTime && (
        <Text size="xs" c="dimmed">
          {timeLabel}:{' '}
          {formatDateTime(reminder.reminder_time)}
        </Text>
      )}
      {(reminder.sent_at || reminder.processed_at) && (
        <Text size="xs" c="dimmed">
          Sent:{' '}
          {formatDateTime(sentTimestamp)}
        </Text>
      )}
    </>
  );
}

interface ReminderData {
  id: string;
  match_id: string;
  reminder_time: string;
  status: 'pending' | 'sent' | 'failed' | 'processed' | 'completed' | 'scheduled';
  error_message?: string;
  created_at: string;
  sent_at?: string;
  processed_at?: string;
  type: 'discord_general' | 'discord_match' | 'discord_player' | 'timed_announcement';
  description?: string;
}

interface ReminderCardProps {
  reminder: ReminderData;
  showDescription: boolean;
}

export function ReminderCard({ reminder, showDescription }: ReminderCardProps): JSX.Element {
  const isTimedAnnouncement = reminder.type === 'timed_announcement';
  const showAnnouncementDescription = showDescription && isTimedAnnouncement && Boolean(reminder.description);
  const textTransform = showDescription ? ('none' as const) : undefined;

  return (
    <Card key={reminder.id} shadow="sm" padding="sm" radius="md" withBorder w="100%" maw={500}>
      <Group justify="space-between" align="flex-start">
        <Stack gap="xs" style={{ flex: 1 }}>
          <Group gap="xs">
            <Badge
              size="xs"
              variant="light"
              color={getReminderStatusColor(reminder.status)}
              style={{ textTransform }}
            >
              {formatReminderStatus(reminder.status)}
            </Badge>
          </Group>

          {showAnnouncementDescription && (
            <Text size="sm" fw={500}>
              {reminder.description}
            </Text>
          )}

          <ReminderTimeSection
            reminder={reminder}
            showDescription={showDescription}
          />

          {reminder.error_message && (
            <Text size="xs" c="red">
              Error: {reminder.error_message}
            </Text>
          )}
        </Stack>
      </Group>
    </Card>
  );
}
