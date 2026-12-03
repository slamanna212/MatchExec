import { useNavigate } from 'react-router';
import { Button, Group, Image, Modal, SimpleGrid, Text, ThemeIcon, Title, Stack, Box, UnstyledButton } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconRocket, IconSettings, IconRestore, IconExternalLink, IconStack2, IconBrandDiscord } from '@tabler/icons-react';
import { motion } from 'framer-motion';
import { logger } from '@/lib/logger/client';
import { RestoreFileModal } from '@/components/settings/restore-file-modal';
import styles from './welcome.module.css';
import { apiPut } from '@/lib/api';

const RESOURCES = [
  {
    title: 'Documentation',
    sub: 'docs.matchexec.com',
    href: 'https://docs.matchexec.com/docs/getting-started/getting-started/',
    Icon: IconStack2,
  },
  {
    title: 'Discord community',
    sub: 'Get help, share setups',
    href: 'https://discord.gg/X2khJC6mRx',
    Icon: IconBrandDiscord,
  },
  {
    title: 'GitHub',
    sub: 'slamanna212/MatchExec',
    href: 'https://github.com/slamanna212/MatchExec',
    Icon: IconStack2,
  },
];

export default function WelcomePage() {
  const navigate = useNavigate();
  const [proModalOpen, { open: openProModal, close: closeProModal }] = useDisclosure(false);

  const [restoreModalOpen, { open: openRestoreModal, close: closeRestoreModal }] = useDisclosure(false);

  const handleGetStarted = () => {
    void navigate('/welcome/discord-setup');
  };

  const completeWelcomeFlow = async () => {
    try {
      await apiPut('/api/welcome-flow', { setupType: 'pro_mode' });
      window.location.href = '/';
    } catch (error) {
      logger.error('Error completing welcome flow:', error);
    }
  };

  const handleProModeConfirm = completeWelcomeFlow;

  return (
    <>
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, ease: 'easeOut' }}
        className={styles.intro}
      >
        {/* Logo orb */}
        <Box className={styles.logoStage}>
          <Box pos="absolute" inset={0}>
            <Box className={`${styles.ring} ${styles.ring1}`} />
            <Box className={`${styles.ring} ${styles.ring2}`} />
            <Box className={`${styles.ring} ${styles.ring3}`} />
          </Box>
          <Box className={styles.logoBob}>
            <Image src="/logo.svg" alt="MatchExec" className={styles.logoImg} fit="contain" />
          </Box>
        </Box>

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2, duration: 0.5 }}>
          <Title order={1} className={styles.welcomeTitle}>
            Welcome to <Box component="span" className={styles.brandText}>MatchExec</Box>
          </Title>
        </motion.div>

        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.35, duration: 0.5 }}>
          <Text c="dimmed" fz={16} mt={4} className={styles.lede}>
            A few minutes to connect your Discord bot and pick your channels — then you&apos;re ready for lift off.
          </Text>
        </motion.div>

        {/* CTAs */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.5, duration: 0.45 }}
          className={styles.ctaRow}
        >
          <Button size="lg" variant="gradient" className={styles.glow} leftSection={<IconRocket size={20} />} onClick={handleGetStarted}>
            Get Started
          </Button>
          <Button size="lg" variant="outline" color="violet.4" leftSection={<IconSettings size={20} />} onClick={openProModal}>
            Pro Mode
          </Button>
          <Button size="lg" variant="outline" color="violet.4" leftSection={<IconRestore size={20} />} onClick={openRestoreModal}>
            Restore Backup
          </Button>
        </motion.div>

        {/* Resource tiles */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.65, duration: 0.45 }}
          className={styles.resourceGrid}
        >
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing={10}>
            {RESOURCES.map((r) => (
              <UnstyledButton key={r.href} component="a" href={r.href} target="_blank" rel="noopener noreferrer" className={styles.resource}>
                <ThemeIcon size={32} radius="md" variant="light" color="violet"><r.Icon size={15} /></ThemeIcon>
                <Box miw={0}>
                  <Text fw={700} fz={13.5}>{r.title}</Text>
                  <Text fz={11.5} c="dimmed" mt={1}>{r.sub}</Text>
                </Box>
                <IconExternalLink size={13} color="var(--mantine-color-dimmed)" />
              </UnstyledButton>
            ))}
          </SimpleGrid>
        </motion.div>
      </motion.div>

      {/* Restore Backup Modal */}
      <RestoreFileModal
        opened={restoreModalOpen}
        onClose={closeRestoreModal}
        onRestored={() => { void completeWelcomeFlow(); }}
        warning="Restores everything from the backup, including matches, tournaments and settings, and skips the setup guide. MatchExec is unavailable for a moment."
      />

      {/* Pro Mode Modal */}
      <Modal
        opened={proModalOpen}
        onClose={closeProModal}
        title={
          <Group gap="sm">
            <ThemeIcon size={38} radius="md" variant="light" color="gold"><IconSettings size={18} /></ThemeIcon>
            <Text span ff="heading" fw={700} fz={18} lts="-0.01em">Pro Mode</Text>
          </Group>
        }
        size="sm"
        radius="md"
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed" lh={1.55}>
            Choose Pro Mode if you already know how to set up a Discord.js bot,
            copy channel and user IDs, and configure Discord applications.
            This will skip the guided setup and take you directly to the app.
          </Text>
          <Group justify="flex-end" gap="sm" mt={4}>
            <Button variant="subtle" onClick={closeProModal}>
              Cancel
            </Button>
            <Button variant="gradient" onClick={handleProModeConfirm}>
              Yes, use Pro Mode
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
