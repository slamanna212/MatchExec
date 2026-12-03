import { useNavigate } from 'react-router';
import { TextInput, PasswordInput, Switch, Button, Alert, Text, Box, Stack } from '@mantine/core';
import { CtaBar, InputCard, StepHero } from '../welcome-parts';
import { useForm } from '@mantine/form';
import { IconArrowRight, IconExternalLink } from '@tabler/icons-react';
import { useState } from 'react';
import { logger } from '@/lib/logger/client';
import { discordIdError } from '@/shared/discord-ids';
import { apiPut, errorMessage } from '@/lib/api';
import welcomeClasses from '../welcome.module.css';

interface DiscordSettings {
  application_id: string;
  bot_token: string;
  guild_id: string;
  announcement_role_id: string;
  mention_everyone: boolean;
}

export default function DiscordSetupPage() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const form = useForm<DiscordSettings>({
    initialValues: {
      application_id: '',
      bot_token: '',
      guild_id: '',
      announcement_role_id: '',
      mention_everyone: false,
    },
    validate: {
      application_id: (v) => discordIdError(v, 'Application ID', true),
      bot_token: (v) => (!v ? 'Bot token is required' : null),
      guild_id: (v) => discordIdError(v, 'Guild ID', true),
      announcement_role_id: (v) => discordIdError(v, 'Announcement role ID'),
    },
  });

  const handleNext = async (values: DiscordSettings) => {
    setLoading(true);
    setError(null);

    try {
      await apiPut('/api/settings/discord', {
        ...values,
        bot_token: values.bot_token?.trim(),
        application_id: values.application_id?.trim(),
        guild_id: values.guild_id?.trim(),
        announcement_role_id: values.announcement_role_id?.trim(),
      }, 'Failed to save Discord settings. Please check your values and try again.');
      await apiPut('/api/welcome-flow/screen', { screen: 3 }).catch((err: unknown) => logger.warning('Could not record the welcome screen:', err));
      navigate('/welcome/channels-setup');
    } catch (err) {
      logger.error('Error saving Discord settings:', err);
      setError(errorMessage(err, 'An error occurred while saving settings.'));
    } finally {
      setLoading(false);
    }
  };

  const handleSkip = async () => {
    await apiPut('/api/welcome-flow/screen', { screen: 3 }).catch((err: unknown) => logger.warning('Could not record the welcome screen:', err));
    navigate('/welcome/channels-setup');
  };

  return (
    <form onSubmit={form.onSubmit(handleNext)}>
      <Stack gap={20}>

        {/* Step hero */}
        <StepHero num="02" eyebrow="Discord" title="Plug in the bot." lede="Three IDs and a token. Five minutes, tops." />

        {/* Error */}
        {error && (
          <Alert color="red" variant="light" onClose={() => setError(null)} withCloseButton>
            {error}
          </Alert>
        )}

        {/* Input cards */}
        <Stack gap={14}>

          {/* Card 1: Application ID */}
          <InputCard
            num={1}
            title="Application ID"
            sub="From the Discord Developer Portal."
            trailing={
              <Button
                variant="outline"
                size="xs"
                rightSection={<IconExternalLink size={13} />}
                disabled={!form.values.application_id || loading}
                onClick={() => {
                  if (form.values.application_id) {
                    const url = `https://discord.com/api/oauth2/authorize?client_id=${form.values.application_id}&permissions=2551204168592720&scope=bot%20applications.commands`;
                    window.open(url, '_blank');
                  }
                }}
                color="violet.4"
                style={{ flexShrink: 0 }}
              >
                Add Bot
              </Button>
            }
          >
            <TextInput
              placeholder="1029384756102938475"
              {...form.getInputProps('application_id')}
              disabled={loading}
            />
          </InputCard>

          {/* Card 2: Bot Token */}
          <InputCard
            num={2}
            title="Bot Token"
            sub="Stays on this machine, stored in your database. Hidden once saved."
          >
            <PasswordInput
              placeholder="••••••••••••••••••••••••••••"
              {...form.getInputProps('bot_token')}
              disabled={loading}
            />
          </InputCard>

          {/* Card 3: Server & Role */}
          <InputCard
            num={3}
            title="Server & Role"
            sub="Where matches happen, and who gets pinged."
          >
            <Stack gap={14}>
              <Box>
                <Text size="sm" fw={500} mb={4}>
                  Guild ID <Box component="span" c="red.5">*</Box>
                </Text>
                <TextInput
                  placeholder="Discord server ID"
                  {...form.getInputProps('guild_id')}
                  disabled={loading}
                />
              </Box>
              <Box>
                <Text size="sm" fw={500} mb={4}>
                  Announcement Role
                </Text>
                <TextInput
                  placeholder="Role ID — or use @everyone"
                  {...form.getInputProps('announcement_role_id')}
                  disabled={loading || form.values.mention_everyone}
                />
              </Box>
            </Stack>
            <Switch
              label={<><Text span fw={700} inherit>Mention @everyone</Text> instead</>}
              mt={4}
              {...form.getInputProps('mention_everyone', { type: 'checkbox' })}
              disabled={loading}
              onChange={(e) => {
                form.setFieldValue('mention_everyone', e.currentTarget.checked);
                if (e.currentTarget.checked) form.setFieldValue('announcement_role_id', '');
              }}
            />
          </InputCard>
        </Stack>

        {/* CTA bar */}
        <CtaBar
          left={<Button variant="subtle" onClick={handleSkip} disabled={loading} c="dimmed">Skip for now</Button>}
          right={(
            <Button type="submit" variant="gradient" className={welcomeClasses.glow} rightSection={<IconArrowRight size={16} />} loading={loading}>
              Continue
            </Button>
          )}
        />

      </Stack>
    </form>
  );
}
