import type { JSX } from 'react';
import { Box, type BoxProps } from '@mantine/core';
import classes from './live-dot.module.css';

/** Pulsing dot for live badges; takes the surrounding text colour unless `c` is set. */
export function LiveDot(props: BoxProps): JSX.Element {
  return <Box component="span" className={classes.dot} aria-hidden {...props} />;
}
