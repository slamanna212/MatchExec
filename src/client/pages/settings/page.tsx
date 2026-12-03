import { Card, Text, Stack, Group, Box, SimpleGrid, ThemeIcon, useMantineTheme } from '@mantine/core';
import { accentCardClass, accentCardStyle } from '@/components/shared/accent-card';
import { useNavigate } from 'react-router';
import {
  IconAdjustments,
  IconVolume,
  IconClock,
  IconBrandDiscord,
  IconPaint,
  IconSettings,
  IconDatabaseExport,
  IconChartBar,
  IconDeviceGamepad2,
  IconInfoCircle,
} from '@tabler/icons-react';
import { PageLayout } from '@/components/PageLayout';
import { PageHeader } from '@/components/PageHeader';

const settingsCategories = [
  {
    title: 'Application',
    description: 'Configure general application behavior and timing',
    href: '/settings/application',
    icon: IconAdjustments,
    color: 'green',
  },
  {
    title: 'Stats',
    description: 'Configure AI-powered scorecard analysis and stat tracking',
    href: '/settings/stats',
    icon: IconChartBar,
    color: 'red',
  },
  {
    title: 'Announcer',
    description: 'Configure voice announcements and TTS for matches',
    href: '/settings/announcer',
    icon: IconVolume,
    color: 'orange',
  },
  {
    title: 'Discord',
    description: 'Bot connection, server, player DMs and notification channels',
    href: '/settings/discord',
    icon: IconBrandDiscord,
    color: 'indigo',
  },
  {
    title: 'Games',
    description: 'Map pools for each game',
    href: '/settings/games',
    icon: IconDeviceGamepad2,
    color: 'blue',
  },
  {
    title: 'Scheduler',
    description: 'Configure automated tasks and their timing',
    href: '/settings/scheduler',
    icon: IconClock,
    color: 'grape',
  },
  {
    title: 'UI',
    description: 'Configure user interface behavior and appearance',
    href: '/settings/ui',
    icon: IconPaint,
    color: 'yellow',
  },
  {
    title: 'Backup & Restore',
    description: 'Export or import the full database, with optional encryption',
    href: '/settings/backup-restore',
    icon: IconDatabaseExport,
    color: 'teal',
  },
  {
    title: 'Info',
    description: 'Documentation, support, credits and copyright',
    href: '/settings/info',
    icon: IconInfoCircle,
    color: 'gray',
  },
];

export default function SettingsPage() {
  const navigate = useNavigate();
  const theme = useMantineTheme();

  return (
    <PageLayout>
      <Stack gap="lg">
        <PageHeader
          icon={IconSettings}
          title="Settings"
          subtitle="Configure MatchExec to match your needs"
        />

        <SimpleGrid type="container" cols={{ base: 1, '616px': 2, '932px': 3 }} spacing="md">
          {settingsCategories.map((category) => {
            const IconComponent = category.icon;
            return (
              <Card
                key={category.href}
                shadow="sm"
                padding="lg"
                radius="md"
                withBorder
                h="100%"
                className={accentCardClass}
                style={accentCardStyle(category.color, theme)}
                onClick={() => navigate(category.href)}
              >
                <Group align="center" gap="md" w="100%" my="auto" wrap="nowrap">
                  <ThemeIcon size={48} radius="md" variant="light" color={category.color}>
                    <IconComponent size="1.5rem" />
                  </ThemeIcon>
                  <Box flex={1} miw={0}>
                    <Text size="md" fw={600} mb="xs">
                      {category.title}
                    </Text>
                    <Text
                      size="sm"
                      c="dimmed"
                      lh={1.4}
                    >
                      {category.description}
                    </Text>
                  </Box>
                </Group>
              </Card>
            );
          })}
        </SimpleGrid>
      </Stack>
    </PageLayout>
  );
}