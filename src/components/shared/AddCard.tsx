/** Dashed placeholder card with an icon and a label ("Add Map", "Add Announcement", image upload). */
import { forwardRef, type ReactNode } from 'react';
import { ActionIcon, Card, Stack, Text, type CardProps, type MantineSize } from '@mantine/core';
import classes from './add-card.module.css';

interface AddCardProps extends Omit<CardProps, 'children'> {
  icon: ReactNode;
  label: ReactNode;
  /** Extra line under the label. */
  hint?: ReactNode;
  iconSize?: MantineSize;
  minHeight?: number;
  disabled?: boolean;
  onClick?: () => void;
}

export const AddCard = forwardRef<HTMLDivElement, AddCardProps>(function AddCard(
  { icon, label, hint, iconSize = 'xl', minHeight = 100, disabled, className, ...props }, ref,
) {
  return (
    <Card ref={ref} withBorder padding="md" radius="md" className={[classes.root, className].filter(Boolean).join(' ')} {...props}>
      <Stack align="center" justify="center" mih={minHeight}>
        <ActionIcon size={iconSize} variant="light" disabled={disabled} component="span">{icon}</ActionIcon>
        <Text size="sm" c="dimmed" ta="center">{label}</Text>
        {hint && <Text size="xs" c="dimmed" ta="center">{hint}</Text>}
      </Stack>
    </Card>
  );
});
