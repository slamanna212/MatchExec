// Custom colours and theme.other keys for TypeScript (https://mantine.dev/theming/colors/#add-custom-colors-types).
import type { DefaultMantineColor, MantineColorsTuple } from '@mantine/core';

type ExtendedCustomColors = 'purple' | 'gold' | 'midnight' | DefaultMantineColor;

declare module '@mantine/core' {
  export interface MantineThemeColorsOverride {
    colors: Record<ExtendedCustomColors, MantineColorsTuple>;
  }

  export interface MantineThemeOther {
    bodyLight: string;
    bodyDark: string;
    surfaceDark: string;
    bronze: string;
    pageMaxWidth: string;
    pageMaxWidthNarrow: string;
  }
}
