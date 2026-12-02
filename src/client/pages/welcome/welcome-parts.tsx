/** Building blocks shared by the welcome flow screens. */
import type { JSX, ReactNode } from 'react';
import { Box, Group, Paper, Stack, Text, ThemeIcon, Title, type MantineColor, type PaperProps } from '@mantine/core';
import classes from './welcome.module.css';

/** Big gradient step number with the eyebrow, title and lede next to it. */
export function StepHero({ num, eyebrow, title, lede }: { num: string; eyebrow: string; title: string; lede: ReactNode }): JSX.Element {
  return (
    <Group gap={18} align="flex-start" wrap="nowrap">
      <Box className={classes.heroNumber}>{num}</Box>
      <Box>
        <Text fz={11} fw={700} lts="0.1em" tt="uppercase" c="gold.6" ff="monospace">{eyebrow}</Text>
        <Title order={2} className={classes.heroTitle} mt={4} mb={2}>{title}</Title>
        <Text c="dimmed" fz={14} mt={4}>{lede}</Text>
      </Box>
    </Group>
  );
}

/** Rounded card on the default surface; `hover` adds the violet focus ring on hover. */
export function WelcomeCard({ hover, highlight, empty, className, children, ...props }: PaperProps & {
  hover?: boolean;
  highlight?: boolean;
  empty?: boolean;
  children: ReactNode;
}): JSX.Element {
  const names = [classes.card, hover && classes.hoverCard, highlight && classes.highlightCard, empty && classes.emptyCard, className];
  return (
    <Paper withBorder radius="lg" className={names.filter(Boolean).join(' ')} {...props}>
      {children}
    </Paper>
  );
}

/** Numbered card with a title, a subtitle and an optional trailing action. */
export function InputCard({ num, title, sub, trailing, children }: {
  num: number;
  title: string;
  sub: string;
  trailing?: ReactNode;
  children: ReactNode;
}): JSX.Element {
  return (
    <WelcomeCard hover pt={16} px={18} pb={18}>
      <Stack gap={12}>
        <Group gap={14} wrap="nowrap">
          <ThemeIcon size={28} radius="md" variant="light" color="violet" className={classes.numBadge}>{num}</ThemeIcon>
          <Box flex={1}>
            <Text fw={700} fz={15} ff="heading" lts="-0.005em">{title}</Text>
            <Text fz={12} c="dimmed">{sub}</Text>
          </Box>
          {trailing}
        </Group>
        {children}
      </Stack>
    </WelcomeCard>
  );
}

/** Value over a small uppercase label. */
export function StatTile({ value, label, color = 'violet.4' }: { value: ReactNode; label: string; color?: MantineColor }): JSX.Element {
  return (
    <WelcomeCard radius="md" py={14} px={18}>
      <Stack gap={2}>
        <Text className={classes.statValue} c={color}>{value}</Text>
        <Text className={classes.statLabel} c="dimmed">{label}</Text>
      </Stack>
    </WelcomeCard>
  );
}

/** Section heading with an icon. */
export function SectionTitle({ icon, children }: { icon: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <Group gap={8} ff="heading" fw={700} fz={16} lts="-0.01em" wrap="nowrap" style={{ flexShrink: 0 }}>
      {icon} {children}
    </Group>
  );
}

/** Sticky bar with the secondary action on the left and the primary one on the right. */
export function CtaBar({ left, right }: { left: ReactNode; right: ReactNode }): JSX.Element {
  return (
    <Paper withBorder radius="lg" py={14} px={18} className={classes.ctaBar}>
      <Group justify="space-between" gap="md">
        {left}
        {right}
      </Group>
    </Paper>
  );
}

