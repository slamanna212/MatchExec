/**
 * Card shell shared by the match, tournament and series dashboards and their history pages: cover image, avatar +
 * title header with a progress ring, optional description, a body (stats row or label/value rows) and optional
 * action buttons. Hover effects live in event-card.module.css.
 */
import type { CSSProperties, JSX, MouseEvent, ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Button, Card, Divider, Grid, Group, Image, Skeleton, Stack, Text, useMantineTheme, type MantineColor } from '@mantine/core';
import { resolveColor } from '@/lib/theme-color';
import classes from './event-card.module.css';

export const PLACEHOLDER_COVER = '/assets/placeholder-cover.png';
/** Accent for cards without a game colour (theme colour key). */
const DEFAULT_ACCENT = 'violet.6';

interface EventCardProps {
  title: string;
  /** Usually the game name. */
  subtitle?: ReactNode;
  /** Extra lines under the subtitle (tournament round, series links, "up next"). */
  meta?: ReactNode;
  /** Avatar / icon on the left of the header. */
  avatar: ReactNode;
  /** Right side of the header, usually a StageRing. */
  ring?: ReactNode;
  /** Cover image URL (placeholder when empty) or a custom cover element. */
  cover?: string | null | ReactNode;
  coverAlt?: string;
  grayscaleCover?: boolean;
  description?: string | null;
  /** Game colour: border tint and hover glow on active cards. */
  accentColor?: string | null;
  variant?: 'active' | 'history';
  onClick: () => void;
  /** Body: an `EventStats` row on active cards, `EventRow`s on history cards. */
  children?: ReactNode;
  /** Footer buttons (`EventCardButton`). */
  actions?: ReactNode;
}

export function EventCard({
  title, subtitle, meta, avatar, ring, cover, coverAlt, grayscaleCover, description, accentColor, variant = 'active', onClick, children, actions,
}: EventCardProps): JSX.Element {
  const theme = useMantineTheme();
  const style = variant === 'active'
    ? ({ '--event-card-accent': resolveColor(accentColor || DEFAULT_ACCENT, theme) } as CSSProperties)
    : undefined;
  const coverNode = typeof cover === 'string' || cover === null || cover === undefined
    ? (
      <Image
        src={cover || PLACEHOLDER_COVER}
        alt={coverAlt ?? `${title} cover`}
        h={140}
        w="100%"
        fit="cover"
        loading="lazy"
        className={`${classes.coverImage}${grayscaleCover ? ` ${classes.grayscale}` : ''}`}
      />
    )
    : cover;

  return (
    <Card
      shadow="sm"
      padding={0}
      radius="md"
      withBorder
      className={`${classes.card} ${variant === 'active' ? classes.active : classes.history}`}
      style={style}
      onClick={onClick}
    >
      <Card.Section className={classes.cover}>{coverNode}</Card.Section>

      <Group mb="md" p="lg" pb={0} wrap="nowrap" align="flex-start">
        {avatar}
        <Stack gap={4} flex={1} miw={0}>
          <Text fw={600} truncate>{title}</Text>
          {subtitle && <Text size="sm" c="dimmed">{subtitle}</Text>}
          {meta}
        </Stack>
        {ring}
      </Group>

      <Stack gap="xs" px="lg" pb={actions ? 0 : 'lg'}>
        {description && <Text size="sm" c="dimmed" lineClamp={2}>{description}</Text>}
        <Divider mb="xs" />
        {children}
      </Stack>

      {actions && <Group mt="md" px="lg" pb="lg" grow>{actions}</Group>}
    </Card>
  );
}

/** Centered "label over value" stats row used on active cards. */
export function EventStats({ items }: { items: Array<{ label: string; value: ReactNode } | false | null | undefined> }): JSX.Element {
  return (
    <Group gap="xl" justify="center">
      {items.filter(Boolean).map((item) => {
        const { label, value } = item as { label: string; value: ReactNode };
        return (
          <Stack key={label} gap={2} align="center">
            <Text size="xs" c="dimmed">{label}</Text>
            {typeof value === 'string' || typeof value === 'number' ? <Text size="sm" fw={500}>{value}</Text> : value}
          </Stack>
        );
      })}
    </Group>
  );
}

/** "Label: value" row used on history cards. */
export function EventRow({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <Group justify="space-between" wrap="nowrap">
      <Text size="sm" c="dimmed">{label}:</Text>
      {typeof children === 'string' || typeof children === 'number' ? <Text size="sm">{children}</Text> : children}
    </Group>
  );
}

/** Footer button that does not trigger the card's own click. */
export function EventCardButton({ color, loading, onClick, children }: {
  color?: MantineColor | string | null;
  loading?: boolean;
  onClick: () => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <Button
      size="sm"
      color={color || 'gray'}
      loading={loading}
      onClick={(e: MouseEvent) => { e.stopPropagation(); onClick(); }}
    >
      {children}
    </Button>
  );
}

/** Loading placeholder matching EventCard; `actions` adds the footer button row. */
export function EventCardSkeleton({ actions = true }: { actions?: boolean }): JSX.Element {
  return (
    <Card shadow="sm" padding={0} radius="md" withBorder>
      <Card.Section><Skeleton height={140} /></Card.Section>
      <Stack p="lg" gap="xs">
        <Group>
          <Skeleton height={40} width={40} radius="md" />
          <Stack gap={4} flex={1}>
            <Skeleton height={16} width="70%" />
            <Skeleton height={12} width="40%" />
          </Stack>
        </Group>
        <Skeleton height={12} width="60%" />
        {actions ? (
          <Group grow mt="sm">
            <Skeleton height={32} radius="sm" />
            <Skeleton height={32} radius="sm" />
          </Group>
        ) : (
          <Skeleton height={12} width="40%" />
        )}
      </Stack>
    </Card>
  );
}

const CARD_SPAN = { base: 12, md: 6, lg: 4 } as const;
const containerVariants = { hidden: { opacity: 0 }, visible: { opacity: 1, transition: { staggerChildren: 0.1 } } };
const itemVariants = { hidden: { opacity: 0, y: 20 }, visible: { opacity: 1, y: 0, transition: { duration: 0.4 } } };

/** Responsive card grid with the staggered entrance animation. Children should be `EventGridItem`s. */
export function EventGrid({ children }: { children: ReactNode }): JSX.Element {
  return (
    <motion.div variants={containerVariants} initial="hidden" animate="visible">
      <Grid>{children}</Grid>
    </motion.div>
  );
}

export function EventGridItem({ children }: { children: ReactNode }): JSX.Element {
  return (
    <Grid.Col span={CARD_SPAN}>
      <motion.div variants={itemVariants} initial="hidden" animate="visible">{children}</motion.div>
    </Grid.Col>
  );
}

/** Grid of skeleton cards for the initial load. */
export function EventCardSkeletonGrid({ count = 6, actions = true }: { count?: number; actions?: boolean }): JSX.Element {
  return (
    <Grid>
      {Array.from({ length: count }).map((_, i) => (
        <Grid.Col key={i} span={CARD_SPAN}><EventCardSkeleton actions={actions} /></Grid.Col>
      ))}
    </Grid>
  );
}
