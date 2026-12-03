/**
 * The MatchExec Mantine theme (https://mantine.dev/theming/colors/).
 *
 * Colours are 10-shade palettes in `theme.colors`; components reference them by name (`color="violet"`,
 * `c="gold.6"`, `bg="dark.6"`) or as CSS variables (`var(--mantine-color-violet-6)`, `--mantine-color-violet-light`,
 * `--mantine-color-default-border`, `--mantine-color-dimmed`, ...). Values that differ per colour scheme and are not a
 * palette come from `theme.other` through `cssVariablesResolver`. No hex literals in components. Per-component
 * looks go through `classNames` with a CSS module (postcss-preset-mantine), not global selectors.
 */
import { createTheme, DEFAULT_THEME, type CSSVariablesResolver, type MantineColorsTuple } from '@mantine/core';
import segmentedControlClasses from '@/components/gradient-segmented-control.module.css';
import inputClasses from './theme/inputs.module.css';
import navLinkClasses from './theme/navlink.module.css';
import modalClasses from './theme/modal.module.css';
import dateClasses from './theme/dates.module.css';

/** Mantine's dark palette with the app's blue-tinted border (4) and surface (6) shades. */
const dark = DEFAULT_THEME.colors.dark.map((shade, index) => ({ 4: '#3a3a44', 6: '#292933' } as Record<number, string>)[index] ?? shade) as unknown as MantineColorsTuple;

export const theme = createTheme({
  primaryColor: 'violet',
  colors: {
    violet: [
      '#f3e8ff',
      '#e9d5ff',
      '#d8b4fe',
      '#c084fc',
      '#a855f7',
      '#9333ea',
      '#7c3aed',
      '#6d28d9',
      '#5b21b6',
      '#420d4a',
    ],
    purple: [
      '#faf5ff',
      '#f3e8ff',
      '#e9d5ff',
      '#d8b4fe',
      '#c084fc',
      '#a855f7',
      '#9333ea',
      '#7c3aed',
      '#6d28d9',
      '#5b21b6',
    ],
    gray: [
      '#f8f9fa',
      '#e8ebec',
      '#e9ecef',
      '#dee2e6',
      '#ced4da',
      '#adb5bd',
      '#6c757d',
      '#495057',
      '#343a40',
      '#212529',
    ],
    dark,
    /**
     * Brand deep purple of the sidebar, mobile header and welcome flow: generateColors('#2d1b69') for 0-5, the brand
     * values for 6-9 (#4c1d95 avatar gradient, #2d1b69 / #241459 / #1a0e3d sidebar gradient).
     */
    midnight: ['#f2effb', '#dfdaf1', '#bdb1e4', '#9986d8', '#7b61cd', '#684ac8', '#4c1d95', '#2d1b69', '#241459', '#1a0e3d'],
    /** Brand gold (logo, active navigation): generateColors('#f7cc02'); shade 6 is the brand value. */
    gold: ['#fffce1', '#fff7cc', '#feed9b', '#fee366', '#fddb3a', '#fdd51e', '#f7cc02', '#e1ba00', '#c8a500', '#ad8e00'],
  },
  headings: {
    fontFamily: 'var(--font-outfit), var(--font-geist-sans), sans-serif',
    fontWeight: '700',
  },
  fontFamilyMonospace: 'var(--font-geist-mono)',
  // variant="gradient" (Button, Badge, ThemeIcon, Text): the brand violet -> midnight gradient.
  defaultGradient: { from: 'violet.6', to: 'midnight.6', deg: 135 },
  other: {
    // Page background behind cards (cssVariablesResolver -> --mantine-color-body)
    bodyLight: '#e9eaee',
    bodyDark: '#101019',
    // Raised surface for inputs, popovers and the inline calendar in dark mode (-> --mantine-color-surface)
    surfaceDark: '#1e1e2e',

    // Third place medal (RankedTable); no palette shade is bronze
    bronze: '#cd7f32',

    // Page layout (PageLayout)
    pageMaxWidth: '72rem',
    pageMaxWidthNarrow: '56rem',
  },
  components: {
    // Buttons use intentional colours with white text; autoContrast still applies elsewhere (Badge, Avatar, ...).
    Button: { defaultProps: { autoContrast: false } },

    TextInput:     { classNames: inputClasses },
    PasswordInput: { classNames: inputClasses },
    NumberInput:   { classNames: inputClasses },
    Textarea:      { classNames: inputClasses },
    Select:        { classNames: inputClasses },
    MultiSelect:   { classNames: inputClasses },
    TagsInput:     { classNames: inputClasses },
    Autocomplete:  { classNames: inputClasses },
    ColorInput:    { classNames: inputClasses },
    FileInput:     { classNames: inputClasses },

    // Every tabbed selector on the site: pill shape with the purple active indicator.
    SegmentedControl: { classNames: segmentedControlClasses, defaultProps: { radius: 'xl' } },

    NavLink: { classNames: navLinkClasses },
    Modal: { classNames: modalClasses },

    DateTimePicker: {
      classNames: { ...inputClasses, ...dateClasses },
      defaultProps: {
        // Same en-US style the detail pages use (Mantine's default is DD/MM/YYYY HH:mm).
        valueFormat: 'MM/DD/YYYY h:mm A',
        popoverProps: { classNames: { dropdown: dateClasses.dropdown } },
      },
    },
    DatePickerInput: {
      classNames: { ...inputClasses, ...dateClasses },
      defaultProps: { popoverProps: { classNames: { dropdown: dateClasses.dropdown } } },
    },
    DatePicker: { classNames: { ...dateClasses, levelsGroup: dateClasses.inline } },
  },
});

/** Scheme-dependent values from `theme.other` (https://mantine.dev/styles/css-variables/#css-variables-resolver). */
export const cssVariablesResolver: CSSVariablesResolver = (t) => ({
  variables: {},
  light: {
    '--mantine-color-body': t.other.bodyLight,
    '--mantine-color-surface': 'var(--mantine-color-white)',
  },
  dark: {
    '--mantine-color-body': t.other.bodyDark,
    '--mantine-color-surface': t.other.surfaceDark,
  },
});
