import { parseThemeColor, type MantineTheme } from '@mantine/core';

/**
 * A theme colour key (`violet.6`, `gray`) or a CSS colour (game data hex) as a value CSS can use, e.g. for a custom
 * property that a CSS module then mixes with alpha(). Mantine's color / c / bg props take keys directly; this is for
 * the places that need the resolved colour.
 */
export function resolveColor(color: string, theme: MantineTheme): string {
  return parseThemeColor({ color, theme }).value;
}
