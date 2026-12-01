import type { JSX } from 'react';
import { Badge, type BadgeProps } from '@mantine/core';
import { statusMeta } from '@/lib/status-meta';

interface StatusBadgeProps extends Omit<BadgeProps, 'color' | 'children'> {
  status: string | null | undefined;
  /** Override the default label for this status (the colour stays the status colour). */
  label?: string;
  /** Pulse dot for live (battle / active) states. */
  live?: boolean;
}

/** Badge with the shared label and colour for a match / tournament / series / map status (`src/lib/status-meta.ts`). */
export function StatusBadge({ status, label, live, variant = 'light', size = 'sm', style, ...rest }: StatusBadgeProps): JSX.Element {
  const meta = statusMeta(status);
  return (
    <Badge color={meta.color} variant={variant} size={size} style={live ? { overflow: 'visible', ...style } : style} {...rest}>
      {live && <span className="live-pulse-dot" style={{ color: variant === 'filled' ? 'white' : undefined }} />}
      {label ?? meta.label}
    </Badge>
  );
}
