import { useMantineTheme, Box } from '@mantine/core';

interface PageLayoutProps {
  children: React.ReactNode;
  /** Use the narrower max-width (56rem) — suitable for single-column settings pages */
  narrow?: boolean;
}

/**
 * Consistent page wrapper used by every top-level page.
 * Centers content and applies a uniform max-width.
 */
export function PageLayout({ children, narrow }: PageLayoutProps): React.ReactElement {
  const theme = useMantineTheme();
  const maxWidth = narrow ? theme.other.pageMaxWidthNarrow : theme.other.pageMaxWidth;

  return (
    <Box
      style={{
        maxWidth,
        margin: '0 auto',
      }}
    >
      {children}
    </Box>
  );
}
