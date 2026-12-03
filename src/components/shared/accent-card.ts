import type { CSSProperties } from 'react';
import { parseThemeColor, type MantineTheme } from '@mantine/core';
import classes from './accent-card.module.css';

export const accentCardClass = classes.root;

/** Style setting the card's accent from a theme colour (`teal.7`) or a CSS colour (game data hex). */
export function accentCardStyle(color: string | null | undefined, theme: MantineTheme): CSSProperties | undefined {
  if (!color) return undefined;
  return { '--accent-color': parseThemeColor({ color, theme }).value } as CSSProperties;
}
