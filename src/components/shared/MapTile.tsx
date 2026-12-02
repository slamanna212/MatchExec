/**
 * Map image tile for the map pickers: lazily loaded cover image with the map name (and optional badges, note and
 * top-right actions) over a bottom gradient. `compact` is the shorter variant that sits on top of a card body.
 */
import type { JSX, ReactNode } from 'react';
import { ActionIcon, Box, Group, Text, type ActionIconProps, type BoxProps, type ElementProps } from '@mantine/core';
import { useLazyBackground } from '@/hooks/useLazyBackground';
import classes from './map-tile.module.css';

interface MapTileProps extends BoxProps, Omit<ElementProps<'div'>, 'children'> {
  name: string;
  imageUrl?: string | null;
  /** Second line under the name (location). */
  subtitle?: string | null;
  /** 16:10 tile that follows the grid column width instead of a fixed height. */
  fluid?: boolean;
  /** Greyed out (switched off). */
  dimmed?: boolean;
  /** Badges / extra lines under the name. */
  children?: ReactNode;
  /** Buttons in the top-right corner (`MapTileAction`). */
  actions?: ReactNode;
  compact?: boolean;
  onClick?: () => void;
}

export function MapTile({ name, imageUrl, subtitle, fluid, dimmed, children, actions, compact, onClick, className, style, ...others }: MapTileProps): JSX.Element {
  const { ref, backgroundImage } = useLazyBackground(imageUrl ?? undefined);
  const names = [classes.root, compact && classes.compact, fluid && classes.fluid, dimmed && classes.dimmed, onClick && classes.clickable, className];

  return (
    <Box ref={ref} className={names.filter(Boolean).join(' ')} style={{ backgroundImage, ...(style as object) }} onClick={onClick} {...others}>
      <Box className={classes.overlay}>
        <Text fw={700} size="sm" lh={1.2} className={classes.name}>{name}</Text>
        {subtitle && <Text fz={11} mt={2} className={classes.subtitle}>{subtitle}</Text>}
        {children}
      </Box>
      {actions && <Group gap={4} className={classes.actions}>{actions}</Group>}
    </Box>
  );
}

/** Small dark button for the tile's top-right corner. */
export function MapTileAction({ title, onClick, children, ...props }: ActionIconProps & { title: string; onClick: () => void; children: ReactNode }): JSX.Element {
  return (
    <ActionIcon size="sm" title={title} aria-label={title} onClick={onClick} className={classes.action} {...props}>
      {children}
    </ActionIcon>
  );
}

/** One-line note under the tile's name. */
export function MapTileNote({ note }: { note: string }): JSX.Element {
  return <Text size="xs" lineClamp={1} title={note} mt={4} className={classes.note}>📝 {note}</Text>;
}
