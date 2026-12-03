import type { CSSProperties } from 'react';
import classes from './assign-participant-card.module.css';

/** Select classNames for the team picker on a tinted participant card. */
export const TEAM_SELECT_CLASSNAMES = { input: classes.teamSelect };

/** Card tint for players without a team (reserve). */
export const RESERVE_CARD_STYLE: CSSProperties = { backgroundColor: 'var(--mantine-color-yellow-3)', borderColor: 'var(--mantine-color-yellow-5)' };
