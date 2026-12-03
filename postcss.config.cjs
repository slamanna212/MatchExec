// Mantine's PostCSS preset: light-dark(), @mixin dark/light/hover/smaller-than/larger-than, rem()/em() in CSS modules.
// It turns light-dark() into [data-mantine-color-scheme] selectors, the way Mantine switches themes.
module.exports = {
  plugins: {
    'postcss-preset-mantine': {},
    'postcss-simple-vars': {
      variables: {
        // Mantine's default breakpoints, for @media (max-width: $mantine-breakpoint-sm) etc.
        'mantine-breakpoint-xs': '36em',
        'mantine-breakpoint-sm': '48em',
        'mantine-breakpoint-md': '62em',
        'mantine-breakpoint-lg': '75em',
        'mantine-breakpoint-xl': '88em',
      },
    },
  },
};
