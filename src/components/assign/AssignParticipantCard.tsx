/**
 * Draggable participant card for the match and tournament team-assignment pages: number avatar, name, join date,
 * an optional action (captain star, map-code toggle), a team picker and the player's signup answers as badges.
 */
import type { CSSProperties, DragEvent, JSX, ReactNode } from 'react';
import { Avatar, Badge, Card, Group, Select, Text } from '@mantine/core';
import { IconGripVertical } from '@tabler/icons-react';
import type { SignupConfig } from '@/shared/types';
import { formatDate } from '@/lib/format-date';

/** Label for a signup answer: the form field's label, else the key turned into words ("preferredRole" -> "Preferred Role"). */
export function signupFieldLabel(key: string, config: SignupConfig | null | undefined): string {
  const field = config?.fields.find((f) => f.id === key);
  if (field?.label) return field.label;
  return key
    .replace(/([A-Z])/g, ' $1')
    .replace(/[-_]/g, ' ')
    .replace(/\b\w/g, (l) => l.toUpperCase())
    .trim();
}

/** The player's signup answers as small badges in `color`; nothing when there are none. */
export function SignupBadges({ data, config, color }: {
  data: Record<string, unknown> | null | undefined;
  config: SignupConfig | null | undefined;
  color: string;
}): JSX.Element | null {
  if (!data || Object.keys(data).length === 0) return null;
  return (
    <Group mt="xs" gap="xs">
      {Object.entries(data).map(([key, value]) => (
        <Badge key={key} size="xs" variant="filled" color={color}>
          {signupFieldLabel(key, config)}: {String(value)}
        </Badge>
      ))}
    </Group>
  );
}

const TEAM_SELECT_STYLES = {
  input: {
    backgroundColor: 'light-dark(rgba(255,255,255,0.8), rgba(37, 38, 43, 0.8))',
    border: '1px solid var(--mantine-color-gray-5)',
    backdropFilter: 'blur(2px)',
    color: 'light-dark(var(--mantine-color-black), var(--mantine-color-white))',
  },
};

interface AssignParticipantCardProps {
  username: string;
  joinedAt: string | null | undefined;
  /** 1-based position shown in the avatar. */
  position: number;
  avatarUrl?: string | null;
  /** Mantine colour of the participant's team (avatar, badges). */
  color: string;
  /** Background / border for the card (team tint, dragging state). */
  cardStyle?: CSSProperties;
  draggable: boolean;
  onDragStart?: (e: DragEvent<HTMLDivElement>) => void;
  onDragEnd?: (e: DragEvent<HTMLDivElement>) => void;
  /** Right side of the header row. */
  action?: ReactNode;
  teamValue: string | null | undefined;
  teamOptions: Array<{ value: string; label: string }>;
  onTeamChange: (value: string | null) => void;
  selectWidth?: number;
  signupData?: Record<string, unknown> | null;
  signupConfig?: SignupConfig | null;
  mb?: string;
}

export function AssignParticipantCard({
  username, joinedAt, position, avatarUrl, color, cardStyle, draggable, onDragStart, onDragEnd, action,
  teamValue, teamOptions, onTeamChange, selectWidth = 120, signupData, signupConfig, mb,
}: AssignParticipantCardProps): JSX.Element {
  return (
    <Card
      shadow="md"
      padding="md"
      radius="md"
      withBorder
      mb={mb}
      style={{ ...cardStyle, cursor: draggable ? 'grab' : 'default' }}
      draggable={draggable}
      onDragStart={draggable ? onDragStart : undefined}
      onDragEnd={draggable ? onDragEnd : undefined}
    >
      <Group justify="space-between" align="center" mb="xs">
        <Group align="center">
          {draggable && <IconGripVertical size={16} color="var(--mantine-color-gray-5)" />}
          <Avatar size="sm" color={color} variant="filled" src={avatarUrl || undefined}>
            {position}
          </Avatar>
          <div>
            <Text fw={500} size="sm" c="dark">{username}</Text>
            <Text size="xs" c="gray.7">Joined: {formatDate(joinedAt)}</Text>
          </div>
        </Group>
        {action}
      </Group>

      <Select
        size="xs"
        value={teamValue ?? null}
        onChange={onTeamChange}
        data={teamOptions}
        w={selectWidth}
        mb="xs"
        styles={TEAM_SELECT_STYLES}
      />

      <SignupBadges data={signupData} config={signupConfig} color={color} />
    </Card>
  );
}
